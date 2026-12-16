package tsnet

import (
	"strings"
	"testing"
	"time"

	"github.com/tale/headplane/internal/traffic"
)

func TestTrafficExpiryAndScope(t *testing.T) {
	s := newTrafficStore()
	a, b := "nodekey:"+strings.Repeat("a", 64), "nodekey:"+strings.Repeat("b", 64)
	now := time.Now()
	d := traffic.Delta{TargetKey: b, Bytes: 52, Path: "direct"}
	if s.record(b, []traffic.Delta{d}, now) || s.record(a, []traffic.Delta{d, d}, now) {
		t.Fatal("self or duplicate")
	}
	if !s.record(a, []traffic.Delta{d}, now) || s.record(a, []traffic.Delta{d}, now) {
		t.Fatal("rate limit")
	}
	got := s.snapshot(now)
	if len(got) != 1 || got[0].SourceKey != a || got[0].TargetKey != b {
		t.Fatal(got)
	}
	if len(s.snapshot(now.Add(time.Minute))) != 0 || len(s.last) != 0 {
		t.Fatal("stale paths")
	}
	d.Path = "derp"
	d.RelayCode = "<bad>"
	if s.record(a, []traffic.Delta{d}, now) {
		t.Fatal("invalid relay")
	}
}
