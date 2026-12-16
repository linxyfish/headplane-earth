// Package traffic samples local Tailscale status without sending probes.
package traffic

// Peer is a subset of local status. Addresses never leave the device.
type Peer struct {
	Active                    bool
	TxBytes, RxBytes          int64
	CurAddr, PeerRelay, Relay string
	TailscaleIPs              []string
}
type Delta struct {
	TargetKey string `json:"targetKey"`
	Path      string `json:"path"`
	RelayCode string `json:"relayCode,omitempty"`
	Bytes     int64  `json:"bytes"`
}

// The path describes the end of the interval, not every byte in it.
type Sampler map[string]Peer

func (s *Sampler) Update(peers map[string]Peer) []Delta {
	var out []Delta
	for key, p := range peers {
		old, ok := (*s)[key]
		if !ok || p.TxBytes < old.TxBytes || p.RxBytes < old.RxBytes {
			continue
		}
		n := (p.TxBytes - old.TxBytes) + (p.RxBytes - old.RxBytes)
		if n <= 0 {
			continue
		}
		d := Delta{TargetKey: key, Bytes: n, Path: "unknown"}
		if p.Active {
			switch {
			case p.PeerRelay != "":
				d.Path = "peer"
			case p.CurAddr != "":
				d.Path = "direct"
			case p.Relay != "":
				d.Path = "derp"
				d.RelayCode = p.Relay
			}
		}
		out = append(out, d)
	}
	*s = peers
	return out
}
