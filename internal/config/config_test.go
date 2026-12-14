package config

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"tailscale.com/tailcfg"
)

func TestPreflightUsesLinkedClientCapability(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/key" || r.URL.Query().Get("v") != fmt.Sprint(tailcfg.CurrentCapabilityVersion) {
			http.Error(w, "unsupported client version", http.StatusBadRequest)
		}
	}))
	t.Cleanup(server.Close)
	if err := validateTSReady(&Config{TSControlURL: server.URL + "/"}); err != nil {
		t.Fatal(err)
	}
}

func loadTestConfig(t *testing.T, tailscaleNetNS string) *Config {
	t.Helper()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(server.Close)

	t.Setenv(DebugEnv, "false")
	t.Setenv(HostnameEnv, "headplane-agent")
	t.Setenv(TSControlURLEnv, server.URL)
	t.Setenv(TSAuthKeyEnv, "test-auth-key")
	t.Setenv(TSNetNSEnv, tailscaleNetNS)
	t.Setenv(WorkDirEnv, t.TempDir())

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() returned an error: %v", err)
	}

	return cfg
}

func TestLoadAgentUDPPort(t *testing.T) {
	for _, tc := range []struct {
		value string
		want  uint16
	}{
		{"", 52232},
		{"0", 0},
		{"65535", 65535},
	} {
		t.Setenv(UDPPortEnv, tc.value)
		if got := loadTestConfig(t, "").UDPPort; got != tc.want {
			t.Errorf("UDP port %q: got %d, want %d", tc.value, got, tc.want)
		}
	}
}

func TestLoadRejectsInvalidUDPPort(t *testing.T) {
	for _, value := range []string{"-1", "65536", "1.5", "auto"} {
		t.Setenv(UDPPortEnv, value)
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), UDPPortEnv) {
			t.Errorf("UDP port %q: expected an error naming %s, got %v", value, UDPPortEnv, err)
		}
	}
}

func TestLoadTailscaleNetNSEnabledByDefault(t *testing.T) {
	cfg := loadTestConfig(t, "")
	if !cfg.TSNetNS {
		t.Fatal("TSNetNS is false, want true")
	}
}

func TestLoadTailscaleNetNSDisabled(t *testing.T) {
	cfg := loadTestConfig(t, "false")
	if cfg.TSNetNS {
		t.Fatal("TSNetNS is true, want false")
	}
}
