package config

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"tailscale.com/tailcfg"
)

// Checks to make sure all required environment variables are set.
// TSAuthKey is only required when there is no existing tsnet state.
func validateRequired(config *Config) error {
	if config.Hostname == "" {
		return fmt.Errorf("%s is required", HostnameEnv)
	}

	if config.TSControlURL == "" {
		return fmt.Errorf("%s is required", TSControlURLEnv)
	}

	if config.WorkDir == "" {
		return fmt.Errorf("%s is required", WorkDirEnv)
	}

	if config.TSAuthKey == "" && !hasExistingState(config.WorkDir) {
		return fmt.Errorf("%s is required for first run (no existing state in %s)", TSAuthKeyEnv, config.WorkDir)
	}

	return nil
}

// hasExistingState checks if tsnet has previously stored identity state.
func hasExistingState(workDir string) bool {
	_, err := os.Stat(filepath.Join(workDir, "tailscaled.state"))
	return err == nil
}

// Pings the Tailscale control server to make sure it's up and running
func validateTSReady(config *Config) error {
	// Headscale applies its minimum client version to /key as well as the handshake.
	testURL := fmt.Sprintf("%s/key?v=%d", strings.TrimRight(config.TSControlURL, "/"), tailcfg.CurrentCapabilityVersion)
	resp, err := http.Get(testURL)
	if err != nil {
		return fmt.Errorf("Failed to connect to TS control server: %s", err)
	}

	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Failed to connect to TS control server: %s", resp.Status)
	}

	return nil
}
