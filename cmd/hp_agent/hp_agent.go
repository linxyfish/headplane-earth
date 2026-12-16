package main

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/tale/headplane/internal/config"
	"github.com/tale/headplane/internal/tsnet"
	"github.com/tale/headplane/internal/util"
	"tailscale.com/net/netns"
)

type output struct {
	PathSupport bool                       `json:"pathSupport,omitempty"`
	Listening   bool                       `json:"listening,omitempty"`
	Traffic     []tsnet.Observation        `json:"traffic"`
	Peer        *tsnet.PeerTiming          `json:"peer,omitempty"`
	DERP        *tsnet.DERPInfo            `json:"derp,omitempty"`
	Self        string                     `json:"self"`
	Hosts       map[string]json.RawMessage `json:"hosts"`
}

type errorOutput struct {
	Error string `json:"error"`
}

func main() {
	log := util.GetLogger()
	cfg, err := config.Load()
	if err != nil {
		log.Fatal("Failed to load config: %s", err)
	}

	log.SetDebug(cfg.Debug)

	if cfg.TSAuthKey == "" {
		log.Info("No TS_AUTHKEY provided; tsnet will use existing state or prompt for interactive login")
	} else {
		prefix := cfg.TSAuthKey
		if len(prefix) > 16 {
			prefix = prefix[:16]
		}
		log.Info("TS_AUTHKEY provided (prefix: %s); connecting with pre-auth key", prefix)
	}

	if !cfg.TSNetNS {
		log.Info("Tailscale network namespace handling disabled")
		netns.SetEnabled(false)
	}

	agent := tsnet.NewAgent(cfg)
	defer agent.Shutdown()

	agent.Connect()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	paths := agent.StartTraffic(ctx)

	enc := json.NewEncoder(os.Stdout)
	scanner := bufio.NewScanner(os.Stdin)

	// Shut down cleanly on signal or stdin close
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGTERM, syscall.SIGINT)

	go func() {
		<-sigCh
		agent.Shutdown()
		os.Exit(0)
	}()

	// Requests are serialized so each command produces exactly one response.
	for scanner.Scan() {
		if scanner.Text() == "traffic" {
			enc.Encode(output{Self: agent.ID, PathSupport: true, Listening: paths.Listening, Traffic: paths.Snapshot()})
			continue
		}
		if nodeKey, ok := strings.CutPrefix(scanner.Text(), "peer "); ok {
			timing, err := agent.MeasurePeer(context.Background(), nodeKey)
			if err != nil {
				enc.Encode(errorOutput{Error: err.Error()})
			} else {
				enc.Encode(output{Self: agent.ID, Peer: timing})
			}
			continue
		}
		measure := scanner.Text() == "netcheck"
		derp, err := agent.DERP(context.Background(), measure)
		if measure {
			if err != nil {
				enc.Encode(errorOutput{Error: err.Error()})
			} else {
				enc.Encode(output{Self: agent.ID, DERP: derp})
			}
			continue
		}
		if err != nil {
			log.Debug("DERP map unavailable: %s", err)
		}

		hosts, err := agent.FetchAllHostInfo(context.Background())
		if err != nil {
			enc.Encode(errorOutput{Error: err.Error()})
			continue
		}

		enc.Encode(output{
			Self:        agent.ID,
			Hosts:       hosts,
			PathSupport: true,
			DERP:        derp,
		})
	}
}
