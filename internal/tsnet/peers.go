package tsnet

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/tale/headplane/internal/util"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/types/key"
)

// FetchAllHostInfo fetches hostinfo for all peers and returns them as a map
// keyed by node public key (e.g., "nodekey:abc123...").
func (s *TSAgent) FetchAllHostInfo(ctx context.Context) (map[string]json.RawMessage, error) {
	log := util.GetLogger()

	stat, err := s.Lc.Status(ctx)
	if err != nil {
		log.Debug("Failed to get status: %s", err)
		return nil, fmt.Errorf("failed to get status: %w", err)
	}

	const maxParallel = 8
	sema := make(chan struct{}, maxParallel)
	var wg sync.WaitGroup
	var mu sync.Mutex

	observedAt := time.Now().UTC()
	nodeMap := addressablePeers(stat)

	result := make(map[string]json.RawMessage)

	for nodeKey, peer := range nodeMap {
		idBytes, err := nodeKey.MarshalText()
		if err != nil {
			log.Debug("Failed to marshal node key: %s", err)
			continue
		}

		nodeID := string(idBytes)
		wg.Add(1)
		sema <- struct{}{}

		go func() {
			defer wg.Done()
			defer func() { <-sema }()

			wctx, cancel := context.WithTimeout(ctx, 3*time.Second)
			defer cancel()

			ip := peer.TailscaleIPs[0].String()
			whois, err := s.Lc.WhoIs(wctx, ip)
			if err != nil {
				log.Debug("WhoIs failed for %s (%s): %s", nodeID, ip, err)
				return
			}

			if whois == nil || whois.Node == nil {
				log.Debug("WhoIs returned nil node for %s (%s)", nodeID, ip)
				return
			}

			// Merge hostinfo with connection status from PeerStatus
			var merged map[string]any
			raw, err := json.Marshal(whois.Node.Hostinfo)
			if err != nil {
				log.Debug("Failed to marshal hostinfo for %s (%s): %s", nodeID, ip, err)
				return
			}
			if err := json.Unmarshal(raw, &merged); err != nil {
				log.Debug("Failed to unmarshal hostinfo for %s (%s): %s", nodeID, ip, err)
				return
			}

			endpoints := make([]string, len(whois.Node.Endpoints))
			for i, ep := range whois.Node.Endpoints {
				endpoints[i] = ep.String()
			}
			merged["Endpoints"] = endpoints
			merged["HomeDERP"] = whois.Node.HomeDERP
			// Relay is the home region even when the path to this peer is direct.
			merged["RelayCode"] = peer.Relay
			if peer.Active && peer != stat.Self {
				merged["AgentObservedAt"] = observedAt
				switch {
				case peer.PeerRelay != "":
					merged["AgentPath"] = "peer"
				case peer.CurAddr != "":
					merged["AgentPath"] = "direct"
				}
			}

			data, err := json.Marshal(merged)
			if err != nil {
				log.Debug("Failed to marshal merged info for %s (%s): %s", nodeID, ip, err)
				return
			}

			mu.Lock()
			result[nodeID] = json.RawMessage(data)
			mu.Unlock()
		}()
	}

	wg.Wait()
	return result, nil
}

// WhoIs needs an address, and Headscale can send a peer without one, such as
// a node whose stored address is outside its current prefixes.
func addressablePeers(stat *ipnstate.Status) map[key.NodePublic]*ipnstate.PeerStatus {
	peers := make(map[key.NodePublic]*ipnstate.PeerStatus)
	if stat.Self != nil && len(stat.Self.TailscaleIPs) > 0 {
		peers[stat.Self.PublicKey] = stat.Self
	}

	for nodeKey, peer := range stat.Peer {
		if peer == nil || len(peer.TailscaleIPs) == 0 {
			continue
		}

		peers[nodeKey] = peer
	}

	return peers
}

// PeerTiming reports one disco reply. Keep endpoint addresses inside the Agent.
type PeerTiming struct {
	MeasuredAt time.Time `json:"measuredAt"`
	Millis     float64   `json:"ms"`
	Path       string    `json:"path"`
	RegionID   int       `json:"regionId,omitempty"`
}

func (s *TSAgent) MeasurePeer(ctx context.Context, nodeKey string) (*PeerTiming, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var pub key.NodePublic
	if err := pub.UnmarshalText([]byte(nodeKey)); err != nil {
		return nil, err
	}
	status, err := s.Lc.Status(ctx)
	if err != nil {
		return nil, err
	}
	peer := status.Peer[pub]
	if peer == nil || len(peer.TailscaleIPs) == 0 {
		return nil, errors.New("peer unavailable")
	}
	return probePeer(ctx, time.Second, func() (*ipnstate.PingResult, error) {
		return s.Lc.Ping(ctx, peer.TailscaleIPs[0], tailcfg.PingDisco)
	})
}

// Discovery can open a direct path after the first relayed response.
// Keep the latest successful reply if later attempts time out.
func probePeer(ctx context.Context, interval time.Duration, ping func() (*ipnstate.PingResult, error)) (*PeerTiming, error) {
	var last *PeerTiming
	for attempt := 0; attempt < 4; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
			case <-time.After(interval):
			}
		}
		if ctx.Err() != nil {
			break
		}
		reply, err := ping()
		if err != nil || reply == nil || reply.Err != "" || !(reply.LatencySeconds > 0) {
			continue
		}
		last = &PeerTiming{Millis: reply.LatencySeconds * 1000, Path: "unknown", MeasuredAt: time.Now().UTC()}
		switch {
		case reply.PeerRelay != "":
			last.Path = "peer"
		case reply.DERPRegionID > 0:
			last.Path, last.RegionID = "derp", reply.DERPRegionID
		case reply.Endpoint != "":
			last.Path = "direct"
			return last, nil
		}
	}
	if last == nil {
		return nil, errors.New("no peer response")
	}
	return last, nil
}
