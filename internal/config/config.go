package config

import (
	"fmt"
	"os"
	"strconv"
)

// Config represents the configuration for the agent.
type Config struct {
	Debug        bool
	Hostname     string
	TSControlURL string
	TSAuthKey    string
	TSNetNS      bool
	UDPPort      uint16
	WorkDir      string
}

const (
	CAFilesEnv      = "HEADPLANE_AGENT_CA_FILES"
	DebugEnv        = "HEADPLANE_AGENT_DEBUG"
	HostnameEnv     = "HEADPLANE_AGENT_HOSTNAME"
	TSControlURLEnv = "HEADPLANE_AGENT_TS_SERVER"
	TSAuthKeyEnv    = "HEADPLANE_AGENT_TS_AUTHKEY"
	TSNetNSEnv      = "HEADPLANE_AGENT_TS_NETNS"
	UDPPortEnv      = "HEADPLANE_AGENT_UDP_PORT"
	WorkDirEnv      = "HEADPLANE_AGENT_WORK_DIR"
)

// Load reads the agent configuration from environment variables.
func Load() (*Config, error) {
	c := &Config{
		Debug:        false,
		Hostname:     os.Getenv(HostnameEnv),
		TSControlURL: os.Getenv(TSControlURLEnv),
		TSAuthKey:    os.Getenv(TSAuthKeyEnv),
		TSNetNS:      os.Getenv(TSNetNSEnv) != "false",
		UDPPort:      52232,
		WorkDir:      os.Getenv(WorkDirEnv),
	}

	if raw := os.Getenv(UDPPortEnv); raw != "" {
		port, err := strconv.ParseUint(raw, 10, 16)
		if err != nil {
			return nil, fmt.Errorf("%s must be an integer from 0 to 65535", UDPPortEnv)
		}
		c.UDPPort = uint16(port)
	}

	if os.Getenv(DebugEnv) == "true" {
		c.Debug = true
	}

	if err := validateRequired(c); err != nil {
		return nil, err
	}

	if err := trustExtraCAs(os.Getenv(CAFilesEnv)); err != nil {
		return nil, err
	}

	if err := validateTSReady(c); err != nil {
		return nil, err
	}

	return c, nil
}
