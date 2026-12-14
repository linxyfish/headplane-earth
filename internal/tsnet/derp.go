package tsnet

import (
	"context"
	"time"

	"tailscale.com/net/netcheck"
	"tailscale.com/net/netmon"
	"tailscale.com/types/logger"
	"tailscale.com/util/eventbus"
)

// Only expose display metadata, never the relay hostnames or credentials.
type Region struct {
	ID        int     `json:"id"`
	Code      string  `json:"code"`
	Name      string  `json:"name"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	Servers   int     `json:"servers"`
	NoMeasure bool    `json:"noMeasure"`
}

type DERPInfo struct {
	Regions []Region        `json:"regions"`
	Latency map[int]float64 `json:"latency,omitempty"`
}

// DERP reads the map distributed by this tailnet, including private relays.
// A normal sync is passive. Only an explicit test opens probe sockets.
func (s *TSAgent) DERP(ctx context.Context, measure bool) (*DERPInfo, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	dm, err := s.Lc.CurrentDERPMap(ctx)
	if err != nil {
		return nil, err
	}
	info := &DERPInfo{Regions: make([]Region, 0, len(dm.Regions))}
	for _, id := range dm.RegionIDs() {
		r := dm.Regions[id]
		if r == nil {
			continue
		}
		info.Regions = append(info.Regions, Region{ID: id, Code: r.RegionCode, Name: r.RegionName, Latitude: r.Latitude, Longitude: r.Longitude, Servers: len(r.Nodes), NoMeasure: r.NoMeasureNoHome})
	}
	if !measure || len(info.Regions) == 0 {
		return info, nil
	}
	bus := eventbus.New()
	defer bus.Close()
	monitor, err := netmon.New(bus, logger.Discard)
	if err != nil {
		return nil, err
	}
	defer monitor.Close()
	client := netcheck.Client{NetMon: monitor, Logf: logger.Discard}
	if err := client.Standalone(ctx, ":0"); err != nil {
		return nil, err
	}
	report, err := client.GetReport(ctx, dm, nil)
	if err != nil {
		return nil, err
	}
	info.Latency = make(map[int]float64)
	for id, duration := range report.RegionLatency {
		info.Latency[id] = duration.Seconds()
	}
	return info, nil
}
