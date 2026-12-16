package traffic

import "testing"

func TestActivity(t *testing.T) {
	p := Peer{TxBytes: 10, Active: true, Relay: "sh"}
	var s Sampler
	sample := func() []Delta { return s.Update(map[string]Peer{"target": p}) }
	if len(sample()) != 0 || len(sample()) != 0 {
		t.Fatal("home region alone is not traffic")
	}
	p.TxBytes = 3
	if len(sample()) != 0 {
		t.Fatal("counter reset")
	}
	for _, c := range []struct {
		addr, peer, want string
		active           bool
	}{{"", "", "derp", true}, {"ip", "", "direct", true}, {"", "peer", "peer", true}, {"", "", "unknown", false}} {
		p.CurAddr, p.PeerRelay, p.Active = c.addr, c.peer, c.active
		p.RxBytes += 100
		got := sample()
		if len(got) != 1 || got[0].Path != c.want || got[0].Bytes != 100 || (got[0].RelayCode != "") != (c.want == "derp") {
			t.Fatalf("%+v for %+v", got, c)
		}
	}
}
