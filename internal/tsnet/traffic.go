package tsnet

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/tale/headplane/internal/traffic"
	"github.com/tale/headplane/internal/util"
)

type Observation struct {
	traffic.Delta
	SourceKey  string    `json:"sourceKey"`
	ObservedAt time.Time `json:"observedAt"`
}
type pair struct{ source, target string }
type TrafficStore struct {
	mu        sync.Mutex
	rows      map[pair]Observation
	last      map[string]time.Time
	Listening bool
}

func newTrafficStore() *TrafficStore {
	return &TrafficStore{rows: make(map[pair]Observation), last: make(map[string]time.Time)}
}

var nodePattern = regexp.MustCompile("^nodekey:[0-9a-f]{64}$")
var codePattern = regexp.MustCompile("^[a-zA-Z0-9_.-]{1,64}$")

func (s *TrafficStore) record(source string, deltas []traffic.Delta, now time.Time) bool {
	if len(deltas) == 0 || len(deltas) > 256 {
		return false
	}
	seen := make(map[string]bool, len(deltas))
	for _, d := range deltas {
		if !nodePattern.MatchString(d.TargetKey) || source == d.TargetKey || seen[d.TargetKey] || d.Bytes <= 0 || d.Bytes > 1<<50 {
			return false
		}
		seen[d.TargetKey] = true
		switch d.Path {
		case "derp":
			if !codePattern.MatchString(d.RelayCode) {
				return false
			}
		case "direct", "peer", "unknown":
			if d.RelayCode != "" {
				return false
			}
		default:
			return false
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if now.Sub(s.last[source]) < 2*time.Second {
		return false
	}
	added := 0
	for _, d := range deltas {
		if _, ok := s.rows[pair{source, d.TargetKey}]; !ok {
			added++
		}
	}
	// Bound both total storage and the share a single reporter can occupy.
	count := 0
	for k := range s.rows {
		if k.source == source {
			count++
		}
	}
	if count+added > 512 || len(s.rows)+added > 8192 {
		return false
	}
	s.last[source] = now
	for _, d := range deltas {
		s.rows[pair{source, d.TargetKey}] = Observation{d, source, now.UTC()}
	}
	return true
}

func (s *TrafficStore) prune(now time.Time) {
	for k, r := range s.rows {
		if now.Sub(r.ObservedAt) >= time.Minute {
			delete(s.rows, k)
		}
	}
	for k, at := range s.last {
		if now.Sub(at) >= time.Minute {
			delete(s.last, k)
		}
	}
}

func (s *TrafficStore) snapshot(now time.Time) []Observation {
	s.mu.Lock()
	s.prune(now)
	out := make([]Observation, 0, len(s.rows))
	for _, r := range s.rows {
		out = append(out, r)
	}
	s.mu.Unlock()
	slices.SortFunc(out, func(a, b Observation) int {
		if a.SourceKey == b.SourceKey {
			return strings.Compare(a.TargetKey, b.TargetKey)
		}
		return strings.Compare(a.SourceKey, b.SourceKey)
	})
	return out
}
func (s *TrafficStore) Snapshot() []Observation { return s.snapshot(time.Now()) }

// Listen only on the tsnet interface. Never trust an identity or timestamp
// supplied by a reporter. Reject routed sources that aren't the peer itself.
func (a *TSAgent) StartTraffic(ctx context.Context) *TrafficStore {
	store := newTrafficStore()
	ln, err := a.Listen("tcp", ":52319")
	if err != nil {
		util.GetLogger().Info("Path receiver unavailable: %s", err)
	} else {
		store.Listening = true
		mux := http.NewServeMux()
		slots := make(chan struct{}, 16)
		mux.HandleFunc("POST /v1/paths", func(w http.ResponseWriter, r *http.Request) {
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			default:
				w.WriteHeader(429)
				return
			}
			remote, err := netip.ParseAddrPort(r.RemoteAddr)
			if err != nil {
				w.WriteHeader(403)
				return
			}
			c, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			who, err := a.Lc.WhoIs(c, r.RemoteAddr)
			if err != nil || who == nil || who.Node == nil || !slices.Contains(who.Node.Addresses, netip.PrefixFrom(remote.Addr(), remote.Addr().BitLen())) || who.Node.Key.IsZero() || who.Node.Key.String() == a.ID {
				w.WriteHeader(403)
				return
			}
			var deltas []traffic.Delta
			dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
			dec.DisallowUnknownFields()
			if dec.Decode(&deltas) != nil || dec.Decode(new(any)) != io.EOF || !store.record(who.Node.Key.String(), deltas, time.Now()) {
				w.WriteHeader(400)
				return
			}
			w.WriteHeader(204)
		})
		server := &http.Server{Handler: mux, ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 4096}
		go func() { <-ctx.Done(); server.Close() }()
		go func() {
			if err := server.Serve(ln); err != nil && err != http.ErrServerClosed {
				util.GetLogger().Debug("Path receiver stopped: %s", err)
			}
		}()
	}
	go func() {
		var sampler traffic.Sampler
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				store.mu.Lock()
				store.prune(now)
				store.mu.Unlock()
				c, cancel := context.WithTimeout(ctx, 3*time.Second)
				st, err := a.Lc.Status(c)
				cancel()
				if err != nil {
					sampler = nil
					continue
				}
				peers := make(map[string]traffic.Peer, len(st.Peer))
				for k, p := range st.Peer {
					if p != nil {
						peers[k.String()] = traffic.Peer{Active: p.Active, TxBytes: p.TxBytes, RxBytes: p.RxBytes, CurAddr: p.CurAddr, PeerRelay: p.PeerRelay, Relay: p.Relay}
					}
				}
				store.record(a.ID, sampler.Update(peers), time.Now())
			}
		}
	}()
	return store
}
