# Next

## Upgrading

- If UDP port `52232` is already in use, set `integration.agent.udp_port` to a free port or use `0` to keep automatic selection. Remove any bind mount that replaces the bundled agent before switching to it.

## Changes

- After creating an auth key, download a MikroTik RouterOS script to register a container with Headscale. The script detects storage on the router and installs at the disk root without requiring a disk name. Choose a compatible private image or the official Tailscale client.

- Enable `headscale.auto_probe` on one Headplane instance to measure paths between online devices every 30 seconds in batches. Traffic paths shows the latest probe latency separately from forwarded bytes, even without an Agent or an open browser.

- Machines and machine details show recent traffic paths separately from active tests. Compatible embedded DERP servers report forwarded bytes. The Agent accepts optional client samples over tailnet TCP port 52319.
- Machines shows approximate IP locations from compatible Headscale DIY servers when a device or relay has no coordinates. Manual pins still take precedence.

- Machines highlights each device’s preferred DERP and offers a latency test to the Agent in each eligible row. Headscale DIY servers with the DERP reports API can show per-device relay timings and receipt times even without an Agent.
- The Headplane Agent now uses UDP port `52232` by default. Publish the same UDP port on the Docker host to help peers connect directly across container restarts.
- Machines now tests UDP connectivity from the local Agent or between two authorized online machines on compatible Headscale DIY servers. Results show direct, DERP and peer relay paths separately and expire after two minutes.
- The optional `update-headplane.sh` script checks for a new image on the configured Compose tag and updates Headplane without restarting Headscale.

## Fixes

- Machine details now show unreported network checks as Unknown. Compatible Headscale DIY servers supply individual checks and the preferred relay even when the Agent has no network information.
- Agent sync gives newly registered temporary nodes time to connect before cleanup, preventing Browser SSH sessions from disappearing during startup.
- The Agent now checks Headscale connectivity using its actual Tailscale capability version, so newer Headscale servers can accept it at startup.
- Scheduled updates can now replace a restarting Headplane container when a new image is available. Stopped and paused containers stay untouched.
- The Compose examples now pass `PASSWORD` and `HEADPLANE_HEADSCALE__API_KEY` from the deployment environment to Headplane so password sign-in works without mounting the environment file.
- Pushing a version tag now publishes the Headplane production image for Linux AMD64 to the configured private registry under both the version and `latest` tags.
- The globe now uses Natural Earth coastlines, preserves geographical coordinates and hides far-side markers. Use Locations to supply missing device and relay coordinates in the current browser.
