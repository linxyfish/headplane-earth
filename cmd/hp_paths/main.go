// hp_paths reports per-peer counter changes over the tailnet without an API key.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"github.com/tale/headplane/internal/traffic"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os/exec"
	"slices"
	"time"
)

var client = &http.Client{Transport: &http.Transport{}, Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func main() {
	agent := flag.String("agent", "", "Headplane Agent Tailscale IP")
	cli := flag.String("tailscale", "tailscale", "Tailscale CLI path")
	flag.Parse()
	ip, err := netip.ParseAddr(*agent)
	if err != nil || ip.Zone() != "" {
		log.Fatal("use -agent <Agent Tailscale IP>")
	}
	var sampler traffic.Sampler
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		if err := sample(*cli, ip.String(), &sampler); err != nil {
			log.Print(err)
		}
		<-ticker.C
	}
}
func sample(cli, ip string, s *traffic.Sampler) error {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, cli, "status", "--json").Output()
	if err != nil {
		*s = nil
		return err
	}
	var stat struct{ Peer map[string]traffic.Peer }
	if err := json.Unmarshal(out, &stat); err != nil {
		*s = nil
		return err
	}
	// Require a peer IP from the local netmap, disable proxies and redirects.
	found := false
	for key, p := range stat.Peer {
		if slices.Contains(p.TailscaleIPs, ip) {
			delete(stat.Peer, key)
			found = true
			break
		}
	}
	if !found {
		*s = nil
		return errors.New("Agent IP missing from local Tailscale peers")
	}
	changes := s.Update(stat.Peer)
	if len(changes) == 0 {
		return nil
	}
	if len(changes) > 256 {
		return errors.New("more than 256 active peers per sample")
	}
	body, err := json.Marshal(changes)
	if err != nil {
		return err
	}
	res, err := client.Post("http://"+net.JoinHostPort(ip, "52319")+"/v1/paths", "application/json", bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusNoContent {
		return fmt.Errorf("Agent response %s", res.Status)
	}
	log.Printf("reported %d active peers", len(changes))
	return nil
}
