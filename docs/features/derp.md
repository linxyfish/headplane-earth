---
title: DERP latency map
description: Inspect DERP relay latencies and active Agent measurements on the Machines page.
---

# DERP latency map

When the [Headplane Agent](/features/agent) is enabled, the **Machines** page
includes a DERP latency panel with an interactive globe showing the tailnet's
DERP regions and measured round-trip times.

## Data sources

The panel distinguishes between two kinds of measurements:

- **Machine reports**: each node's latest STUN timings reported to the tailnet
  (`NetInfo.DERPLatency`), split into IPv4 and IPv6 when available, along with
  its preferred (`Home`) relay region. Selecting a machine also shows the last
  observed path between that machine and the Agent (direct, peer relay, or DERP)
  when traffic was recently active.
- **Agent test**: an on-demand `netcheck` run directly from the Headplane
  Agent against the tailnet's current DERP map, including private or custom
  relays.

## Reading the globe

- Hover over or tap the **yellow** test source to compare round-trip times to
  every relay region, sorted from lowest to highest. Select a different source
  to switch between machine reports and the Agent's last test.
- Hover over or tap a **green** relay to see its latency from the selected source
  and any separate IPv4 and IPv6 results. Use Tab and Enter to open a marker
  with the keyboard and Escape to close it.
- Select a region in the list to bring it into view and highlight its path.
  **Home** indicates a preferred relay. Actual traffic may take another path.

Each result is a round-trip time in milliseconds for a region, which may contain
multiple servers. **No sample** or a dash means the source has no measurement.
The globe labels schematic positions for missing coordinates, regions on the
far side, and markers moved apart to prevent overlap. Dashed lines indicate a
schematic endpoint or a missing measurement.

## Running an active test

1. Enable and connect the [Headplane Agent](/features/agent).
2. Open the **Machines** page with an account that can manage machines.
3. Click **Test from Agent** to measure round-trip times from the Agent host to
   every measurable region in the current DERP map.

Active tests are serialized with Agent syncs and rate-limited to one run every
10 seconds. Measurements reflect latency from the Headplane Agent host, not from
individual client devices.
