---
title: DERP latency map
description: Inspect DERP relay latencies and active Agent measurements on the Machines page.
---

# DERP latency map

The **Machines** page shows an interactive globe with DERP regions and
round-trip times. A server with the optional DERP reports API can supply the
map and machine reports on its own. Enable the [Headplane Agent](/features/agent)
for active tests and connection paths.

## Data sources

The panel distinguishes between three kinds of measurements.

- **Machine reports**: each node's latest STUN timings reported to the tailnet
  (`NetInfo.DERPLatency`), split into IPv4 and IPv6 when available, along with
  its preferred (`Home`) relay region. Selecting a machine also shows the last
  observed path between that machine and the Agent (direct, peer relay, or DERP)
  when traffic was recently active.
- **Agent test**: an on-demand `netcheck` run directly from the Headplane
  Agent against the tailnet's current DERP map, including private or custom
  relays.
- **Test to Agent** sends one Tailscale discovery ping from the Agent to the
  selected online machine. The result shows the round-trip time and the path
  used by that reply. A first reply can use a relay before a direct path opens.

## Receiving machine reports from Headscale DIY

Deploy the Headscale DIY build with the authenticated `GET /api/v1/derp-latency`
endpoint alongside this Headplane version. Headplane uses the existing Headscale
API credentials. Open **Machines** with machine read access. The server checks
for reports every 15 seconds and notifies open pages when they change. If the
endpoint is missing, Headplane uses available Agent data and checks for the
extension again after five minutes. Stock Headscale can discard relay timings.

For the repository’s Compose example, replace the stock Headscale image with
the patched DIY image and use the health command supported by that image.
The current DIY branch uses the following health check. Keep the original
command for stock versions that use `health`.

```yaml
services:
  headscale:
    healthcheck:
      test: ["CMD", "headscale", "debug", "health"]
```

The server keeps the latest accepted, nonempty report per node in memory for
up to 24 hours. Restarting Headscale clears these samples. **Received** shows
when the server received a report. Tailscale can reuse measurements and skip
updates when only latency changes. Neither refreshing the page nor syncing the
Agent requests a new measurement from the device.

## Reading the globe

- Hover over or tap the **yellow** test source to compare round-trip times to
  every relay region, sorted from lowest to highest. Select a different source
  to switch between machine reports and the Agent's last test.
- A star on the globe and a highlighted first row mark the machine’s **Home DERP**.
  **Fastest** marks the lowest reported time. Selecting another region keeps the
  home marker in place.
- Hover over or tap a **green** relay to see its latency from the selected source
  and any separate IPv4 and IPv6 results. Use Tab and Enter to open a marker
  with the keyboard and Escape to close it.
- Select a region in the list to bring it into view and highlight its path.
  **Home** indicates a preferred relay. Actual traffic may take another path.

Each relay result is a round-trip time in milliseconds for a region, which may
contain multiple servers. **No sample** or a dash means the source has no measurement.
The globe labels schematic positions for missing coordinates, regions on the
far side, and markers moved apart to prevent overlap. Dashed lines indicate a
schematic endpoint or a missing measurement.

## Checking latency to Headscale’s embedded relay

Select a machine under **Source**. The yellow line connects that machine to
Headscale’s embedded DERP region. Read the latest reported round-trip time
below the globe. Select another region to compare its green line with the
yellow line. Selecting **Agent test** switches both lines to the Agent’s results.

Headplane reads `derp.server.enabled` and `derp.server.region_id` from the
Headscale configuration at `headscale.config_path`. The yellow line appears
when the enabled region matches the DERP map or a machine report. A missing
sample leaves the latency blank or marked **No sample**. The measurement
covers the relay region. It does not measure the Headscale control API or
show which relay carries traffic.

## Measuring a machine’s path to the Agent

Click **Test to Agent** in an online machine’s row or select the machine in
the panel and use the same action. The Agent cannot test itself. The result
appears in the machine row and in the panel.
The yellow line now ends at the blue Agent marker. The result shows a direct
connection, a peer relay, or the DERP region used when available. Switching
sources clears this result. A machine can respond even if its report omits
DERP timings.

Run the Agent on the Headscale host to measure the tailnet path to that host.
An Agent on another machine measures the path to its own host. This test
requires an Agent binary that ships with this version of Headplane.

## Testing relay regions

1. Enable and connect the [Headplane Agent](/features/agent).
2. Open the **Machines** page with an account that can manage machines.
3. Click **Test relays** to measure round-trip times from the Agent host to
   every measurable region in the current DERP map.

Both active tests require permission to manage machines and share a limit of
one run every 10 seconds. Retry when the Agent has finished syncing.
