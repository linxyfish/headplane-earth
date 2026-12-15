package tsnet

import (
	"context"
	"net/netip"
	"testing"
	"time"

	"tailscale.com/ipn/ipnstate"
	"tailscale.com/types/key"
)

func TestAddressablePeersSkipsPeersWithoutAddresses(t *testing.T) {
	self := key.NewNode().Public()
	reachable := key.NewNode().Public()
	unaddressed := key.NewNode().Public()

	stat := &ipnstate.Status{
		Self: &ipnstate.PeerStatus{
			PublicKey:    self,
			TailscaleIPs: []netip.Addr{netip.MustParseAddr("100.64.0.1")},
		},
		Peer: map[key.NodePublic]*ipnstate.PeerStatus{
			reachable: {
				PublicKey:    reachable,
				TailscaleIPs: []netip.Addr{netip.MustParseAddr("100.64.0.2")},
			},
			unaddressed: {PublicKey: unaddressed},
		},
	}

	peers := addressablePeers(stat)
	if len(peers) != 2 || peers[self] == nil || peers[reachable] == nil {
		t.Fatalf("expected self and the addressed peer, got %v", peers)
	}
}

func TestProbePeerWaitsForDirectPath(t *testing.T) {
	replies := []*ipnstate.PingResult{
		{LatencySeconds: 0.08, DERPRegionID: 999},
		{LatencySeconds: 0.06, PeerRelay: "relay", Endpoint: "ambiguous"},
		{LatencySeconds: 0.02, Endpoint: "direct"},
	}
	got, err := probePeer(context.Background(), 0, func() (*ipnstate.PingResult, error) {
		r := replies[0]
		replies = replies[1:]
		return r, nil
	})
	if err != nil || got.Path != "direct" || got.Millis != 20 || got.RegionID != 0 {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestProbePeerPreservesLastRelayWhenBudgetExpires(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	got, err := probePeer(ctx, time.Second, func() (*ipnstate.PingResult, error) {
		cancel()
		return &ipnstate.PingResult{LatencySeconds: 0.03, PeerRelay: "relay", Endpoint: "ambiguous"}, nil
	})
	if err != nil || got.Path != "peer" || got.Millis != 30 {
		t.Fatalf("got %+v, %v", got, err)
	}
}
