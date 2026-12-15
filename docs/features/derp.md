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

- **Machine reports** show the most recent STUN samples received from the selected machine. IPv4 and IPv6 samples are kept separate. Home marks the preferred relay. Fastest marks the lowest measured latency. Neither indicates a current route.
- **Agent test** runs netcheck from the Headplane Agent against the current tailnet DERP map, including private regions. These samples belong to the Agent only.
- **Direct connections** shows the path between a chosen source and each target. A test uses Tailscale discovery pings, independently of the DERP measurements.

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

## Machine connectivity

Open a machine and check **Connectivity** for the preferred DERP, UDP and IPv6
availability, NAT mapping behavior and port mapping protocols. Headplane uses
each boolean reported by the authenticated Headscale DIY endpoint and fills
missing checks from the Agent when available. A disabled Agent does not hide
server reports. **Unknown** indicates that neither source supplied a result.
Current Tailscale versions can omit NAT hairpinning entirely.

A stable mapping can help peers connect directly. An undetected port mapping
protocol alone does not indicate a connection problem. The preferred DERP can
differ from the current traffic path. These checks reflect the last reported
state and can be stale for offline machines. The time shown for a DERP latency
sample applies only to that sample.

## Reading the globe

Select a region in the list or on the globe. Use the arrows to rotate, the zoom controls to separate nearby points, and Reset view to see both ends again. The list includes all regions, including those behind the globe, at the same coordinates, and without coordinates. The blue dashed arc identifies a measured round trip to a region. A square marks a device and a circle marks a region. An amber circle marks the home region. Embedded identifies the configured Headscale relay when it matches the map.

The globe uses Natural Earth land at 1:50m and an orthographic projection. Device coordinates come from Hostinfo.Location and relay coordinates from the DERP map. Valid coordinates take precedence over IP estimates. A region can contain multiple servers.

When a coordinate pair is missing, invalid or zero, the DIY server looks up a public IPv4 or IPv6 address in its local [DB-IP City Lite database](https://db-ip.com/db/download/ip-to-city-lite) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). It checks device endpoints in reported order. A DERP node with no configured IP can use its hostname through the server's DNS resolver. DNS results are cached for 15 minutes, misses for one minute. Only coordinates and their origin, plus city and country when available, are added to the authenticated report. No device IP is sent to an external geolocation service.

An **IP estimate** represents the network exit. VPNs, shared addresses, mobile networks, anycast and CDNs can place it far from the physical device. Private addresses and Tailscale addresses cannot supply a location. A lookup miss leaves the marker off the globe. To disable IP estimates, set `DERP_GEOIP_DB=off` on Headscale and restart it. For an updated database, mount a trusted City MMDB read-only at `/usr/share/headscale/city.mmdb` and recreate the container. Never truncate a live memory-mapped database.

Use **Locations** to enter WGS84 latitude and longitude in decimal degrees. West and south use negative values. Manual pins override the supplied coordinates. They are kept in this browser's local storage by node public key or region ID and code. Clear pins on shared browsers or after a device moves. Use **Clear pin** to return to the reported value. Pins do not change the tailnet configuration.

## Checking a connection

1. Open **Machines** and select **Direct connections**. Choose a source. Local means the Agent host. To measure from another node to the Agent, choose that node as the source and the Agent as the target.
2. Select **Test** beside an online target. The machine row shortcut always probes from the Agent. Both probes require machine write permission. Offline and expired endpoints cannot be tested.
3. Read the path, measurement time and round-trip time. A green solid line means direct UDP. A dashed amber line means a DERP or peer relay replied. A relay can be temporary. Direct UDP can also be a LAN connection. A timeout leaves the path unknown. Lines describe relationships, not physical cable routes. A missing endpoint or known relay coordinate suppresses that line.

Active results stay on this page for two minutes. Recent active paths from the Agent's status are marked **Observed**. A preferred DERP alone never confirms a relay path. Source and destination are directional. Changing the source never copies a result from another pair.

Remote tests require the DIY server advertising `peerPing`. It sends a Disco request to the source over the control channel and accepts a one-time Noise response. Only approved peers with a matching directional network grant are eligible. Each source can have one test in flight with a two-second cooldown. The server allows 12 seconds and up to four attempts, retrying relay replies as a direct path may open. The local Agent uses up to four attempts within eight seconds. A sleeping mobile client may need to reconnect before replying.

## Testing relay regions

1. Enable and connect the [Headplane Agent](/features/agent).
2. Open the **Machines** page with an account that can manage machines.
3. Click **Test relays** to measure round-trip times from the Agent host to
   every measurable region in the current DERP map.

The two Agent tests require permission to manage machines and share a limit of
one run every 10 seconds. Retry when the Agent has finished syncing.
