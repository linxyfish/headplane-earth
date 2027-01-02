---
title: DERP latency map
description: Inspect DERP relay latencies and active Agent measurements on the Machines page.
---

# DERP latency map

The **Machines** page shows an interactive globe with DERP regions and
round-trip times. A server with the optional DERP reports API can supply the
map and machine reports on its own. Enable the [Headplane Agent](/features/agent)
for active tests and connection paths.

## Import local DERP maps and choose a device relay

Open **Machines → DERP management** at `/admin/derp` with network and policy write access.
Use a writable database policy and mount the Headscale config directory in Headplane.
Set `headscale.derp_map_dir` to the directory seen by Headscale if its mount path differs.
Back up the policy and configuration before importing.

**Preview import** reads YAML files listed in `derp.paths` next to the mounted config.
Review region IDs, endpoints and weights. **Import into database** copies missing custom
regions (900–999) into `derpMap.Regions`, including STUN-only nodes alongside relays.
Conflicting entries, unsupported fields and changed previews block the write. Existing
files stay mounted. Removing an override can expose the file entry again. After checking
client maps, operators can separately retire redundant paths if another startup source remains.
The embedded region stays in the main config.

Upgrade Headscale DIY before Headplane to enable database weights and device preferences.
Only servers advertising `supportsDerpPreferences` import file scores into `derpRegionScores`.
These override file scores by region. Older servers keep file weights. Standard policy
`derpMap.HomeParams` is ignored by Headscale.

**Choose relay** sets a preferred region for a registered device ID in `derpNodePreferences`.
**Automatic** removes its override and uses global weights and client latency again.
The last reported home region can lag the preference until the client measures latency.
Other regions stay available for failover. Direct paths remain available. Check the received
weights with `tailscale debug derp-map` and the selected home relay with `tailscale status --json`.
Before downgrading to a server without this extension, restore file sources and remove both
custom top-level policy fields, including empty maps.

## Track deployment and check a relay

Open **Machines → DERP management** with network and policy read access. A standalone DERP server does not register as a machine. A relay installed before tracking was available can be checked without reinstalling. Enter its dedicated DNS name, region ID, public TLS port and public STUN port, then select **Run checks**. Select **Check another** if other relays are already tracked. For supported single-node policy regions, select the hostname to fill the form.

Network and policy writers can check and track relays even with a read-only Headscale policy. Headplane stores up to 100 distinct endpoints and their latest results in its own database, visible to DERP readers. Installer and region exports save the platform and endpoint by default for writers. Select the platform when checking an untracked relay. Existing tracking records default to MikroTik. Changing platform clears earlier checks and revokes pending installer reports. Disable **Track this export in DERP** for a local-only export. **Stop tracking** removes the record and revokes pending reports. Neither operation modifies the relay or publishes a region.

- **RouterOS** displays the last stage sent by an opted-in installer. Without a report, inspect the router terminal. Import completion only confirms startup during installation.
- **Public checks** run from the Headplane host, once per request, with a ten-second minimum interval per instance. All DNS answers must be public unicast. One address is tested, preferring IPv4. TLS verifies the hostname and trust chain. The DERP probe expects an empty HTTP 200 with wildcard CORS at `/derp/probe` and follows no redirects. STUN checks a UDP binding response. For IPv4-mapped IPv6 replies (`::ffff:a.b.c.d`), Headplane checks the embedded IPv4 address. A private mapping can indicate source NAT on inbound packets. These checks do not exercise client authorization or peer traffic.
- **DERP Map** compares the region ID against the reported map separately from saved policy. A matching ID alone cannot verify a hostname. A missing report source leaves publication unknown. Check the policy or the mounted region file if IDs conflict.
- **Region samples** counts devices with latency reports for the region, once per device across both address families. The displayed date is the latest receipt time. No samples may mean an idle client or disabled measurements. Run `tailscale netcheck` on a client to confirm the region appears.

The visible page refreshes every five seconds while awaiting an installer report and every 30 seconds otherwise. Refreshing does not send new probes. Check the last test time before using older results.

## Add a checked relay to the map

Select **Add to DERP Map** on the tracked relay, review the endpoint and confirm. The shortcut requires network and policy write access and four successful public checks less than 15 minutes old. Warnings and skipped probes require a new test. Headplane reads the endpoint from the stored check, checks the latest map and rejects stale revisions and reserved IDs. The 100 IDs from 900 to 999 are candidates for this workflow. Each added region uses one ID. The page shows the free count from the available map and policy.

- With a compatible writable database policy, the change uses the policy API. The map may take time to reflect the saved policy.
- In file mode, enable a working Headscale restart integration and the authenticated DIY reports API. Mount the whole configuration directory read-write in Headplane and make it readable by Headscale. For different mount points set `headscale.derp_map_dir` in Headplane to the absolute path of that directory as seen by Headscale. Mounting the configuration file alone prevents atomic replacement. Check directory permissions before use.

File publication creates `headplane-derp-<id>.yaml` beside the configuration and appends its path to `derp.paths`. Existing map files and the ACL stay unchanged. Confirmation restarts Headscale and briefly interrupts the control service. If the new region ID, code and server count cannot be confirmed, Headplane attempts to restore the previous configuration and restart again. Check service logs and the mounted files if recovery fails. Avoid concurrent external edits. To withdraw a file region, remove its path from the Headscale configuration and restart Headscale. Stopping tracking alone leaves the map unchanged.

## Manage a relay region

Open **Machines → DERP management** with network and policy read access. Search by region, ID or hostname and refresh to read the current map. The table combines the Headscale reports API (or Agent) with policy entries. An entry in the table does not prove that the relay is reachable.

Choose **Add DERP relay** and select **Linux Docker** or [MikroTik RouterOS](/features/mikrotik). Download the installer and the separate region YAML. The region export and policy change need no WAN interface. Only a router install needs the interface name. Neither export creates a Headscale key or changes the running network.

### Install a Linux Docker relay

1. Install Bash and Docker Engine on the Linux host. Point a dedicated DNS name at the host. Enter a trusted HTTPS Headscale URL reachable from the container. The relay uses the Headscale `/verify` endpoint and denies new clients when verification fails.
2. Choose the public TCP and STUN UDP ports. Allow STUN directly to the host (default UDP 3478). Check host, cloud and upstream firewall rules. Docker publishes the selected ports when the container starts.
   - **HTTPS direct** on 443 uses automatic certificates. Reserve TCP 80 and 443.
   - **HTTPS direct** on another port (e.g. 8443) uses manual TLS. Place the PEM full chain and private key in `/var/lib/headplane-derp/<id>/certs/` as `<hostname>.crt` and `<hostname>.key` before installation. Restrict key permissions and restart the container after renewal.
   - **HTTP via proxy** requires a TLS reverse proxy on the same host. Preserve HTTP/1.1 Upgrade and forward to `http://127.0.0.1:8080` or the selected local port. Use a different public HTTPS port. Only the public endpoint goes in the map.
3. Transfer and review `derper-linux.sh`. If needed, sign in to the project registry with read-only access using `sudo docker login docker.aab.icu`. Run `sudo bash derper-linux.sh`. Docker uses the local `docker.aab.icu/derper:v1.102.5` image or pulls it if missing. No registry credentials or registration keys are stored in the export.
4. Check `sudo docker logs headplane-derper-<id>`. The installer leaves an existing container of the same name intact. Keep `/var/lib/headplane-derp/<id>` for identity and certificates. Linux uses public checks without RouterOS progress reports.
5. Run **Public checks** in Headplane before publishing. New Linux regions use code `linux-<id>` and name `Linux <id>`. Editing an existing policy endpoint keeps its original name and code.

### Publish the region

After deploying and testing the relay, use **Publish to DERP Map** to add a policy region. This requires network and policy write access, an existing writable database policy, support for `derpMap` and a map available for collision checks. Use an unused ID from 900 to 999. The region is published to connected devices. Confirm reception with `tailscale netcheck`. Avoid simultaneous edits in the ACL editor or other instances. The page rejects stale revisions, but the Headscale policy API does not offer atomic conditional writes.

Use **Edit / export** for supported single-node policy regions. **Remove** deletes the policy entry after confirmation, which may reveal a region from another source. Neither changes containers or router rules. Embedded, upstream and complex regions remain read-only. When the shortcut is unavailable, export the YAML and add it to `derp.paths` manually.

### Toggle the official Tailscale DERP source

In **Machines → DERP management**, use the **Tailscale official DERP source** switch to remove or restore `https://controlplane.tailscale.com/derpmap/default` in Headscale's `derp.urls`. Any other custom URLs in `derp.urls`, local files in `derp.paths`, policy regions and the embedded DERP server stay intact.

- Toggling requires network and policy write access and a writable Headscale configuration file.
- Disabling the official source requires at least one remaining fallback source (a custom policy region, a `derp.paths` file, another `derp.urls` entry or an enabled embedded DERP server), because Headscale refuses to start with an empty DERP map.
- With a Headscale restart integration enabled, Headplane restarts Headscale automatically after confirmation and rolls back `derp.urls` if Headscale fails to become healthy. Without an integration, restart Headscale manually for the change to take effect.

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
