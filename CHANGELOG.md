# Next

## Upgrading

- Upgrade Headscale DIY before using per-device DERP preferences and database weights. Remove `derpNodePreferences` and `derpRegionScores` from the policy before downgrading.
- To edit auth keys in place, upgrade the Headscale DIY server to a build with auth key updates. Older servers continue to offer the operations they support.
- If UDP port `52232` is already in use, set `integration.agent.udp_port` to a free port or use `0` to keep automatic selection. Remove any bind mount that replaces the bundled agent before switching to it.

## Changes

- Dashboard navigation now appears in a left sidebar. The current page stays highlighted, including on machine details and settings pages. On small screens, open the menu at the top left.
- DERP management previews and imports local region files into database policies. Each device can prefer one region or use automatic weighted selection.
- Machines shows a **Direct UDP disabled** badge after a successful SSH configuration change or status check. Use **Check current status** to detect an existing setting or refresh the badge after an external change.
- Browser SSH starts downloading and compiling its client while the username prompt is open. Submitting the form reuses the download. Production builds compress and version the client and terminal fonts, which load in parallel during connection.
- In Machines → DERP management, toggle the official Tailscale DERP map source (`https://controlplane.tailscale.com/derpmap/default`) in Headscale's `derp.urls` while preserving custom URLs, `derp.paths`, policy regions and embedded DERP. Disabling requires at least one remaining DERP source and rolls back automatically if a managed Headscale restart fails.
- In Machines → DERP management, choose Linux Docker to download a relay installer and region YAML, check the public endpoint and publish it with a Linux region name. Choose direct HTTPS or a local reverse proxy.

- Edit notification destinations, subscriptions and templates in dialogs from their cards. Preview a test before sending it and see the DERP region in connection change alerts.
- Send iPhone alerts through Bark. Paste an api.day.app push URL to import its device key, group and history lifetime, then preview and test an event template.
- Configure bank and Telegram notification destinations in Settings, send a test message, and manage reusable plain-text templates with validated variables.
- Subscribe tested destinations to offline, recovery and connection path changes. Preview event examples and see which destinations use each template.
- Find users under Settings and DERP management under Machines. Choose Add machine → MikroTik RouterOS to prepare a node, a relay or both. Existing bookmarks still work.
- Browser SSH can now connect through a selected Tailscale SSH jump host with a separate Linux username. The browser verifies the destination host key using the Agent. Rebuild the SSH module alongside the web app for native installations.
- Open the SSH terminal directly from any machine row or its details. The login page explains how to enable Tailscale SSH when it has not been detected. The terminal shows the current user and host, with disconnect and reconnect controls.

- Use Browser SSH with password sign-in by setting `server.password_ssh_user_id` to a dedicated Headscale user ID. Machine administrators can preview and apply Peer Relay settings over SSH. Native builds need the matching updated Browser SSH module.

- After creating an auth key, download Tailscale or copy a Linux install command before registering a device. Ubuntu 24.04 users can choose the USTC mirror if the official installer is unreachable.
- Choose direct HTTPS or an HTTP origin behind a TLS reverse proxy when exporting MikroTik DERP installers. HTTP forwarding is limited to one proxy IPv4 address. Public checks and published regions use the client-facing HTTPS port.

- Add a checked relay directly from DERP. The confirmation shows the saved endpoint and whether Headscale will restart. File-mode publication preserves existing maps and attempts rollback if the new region cannot be confirmed.
- Track unpublished DERP relays, run public DNS, TLS, DERP and STUN checks and inspect regional device reports. Relay-only MikroTik installers can optionally report their installation stage over HTTPS.
- Open DERP to manage compatible single-node policy regions and export a MikroTik installer without creating a device key. Use a custom public TLS port with a manual certificate to keep existing web services on ports 80 and 443. Machines now has a separate MikroTik node shortcut.
- In Settings → Auth keys, delete a key after confirmation or edit an active key's description, expiration, tags and device options on a compatible server. Existing devices keep their settings.
- In Settings → Auth keys → MikroTik, download a RouterOS installer for a node, a DERP relay or both. Relay modes pull `docker.aab.icu/derper:v1.102.5` by default, retain the local archive option, include a separate region YAML and check clients through Headscale. Node installers can prompt for a key on the router or include a newly created key.

- Enable `headscale.auto_probe` on one Headplane instance to measure paths between online devices every 30 seconds in batches. Traffic paths shows the latest probe latency separately from forwarded bytes, even without an Agent or an open browser.

- Machines and machine details show recent traffic paths separately from active tests. Compatible embedded DERP servers report forwarded bytes. The Agent accepts optional client samples over tailnet TCP port 52319.
- Machines shows approximate IP locations from compatible Headscale DIY servers when a device or relay has no coordinates. Manual pins still take precedence.

- Machines highlights each device’s preferred DERP and offers a latency test to the Agent in each eligible row. Headscale DIY servers with the DERP reports API can show per-device relay timings and receipt times even without an Agent.
- The Headplane Agent now uses UDP port `52232` by default. Publish the same UDP port on the Docker host to help peers connect directly across container restarts.
- Machines now tests UDP connectivity from the local Agent or between two authorized online machines on compatible Headscale DIY servers. Results show direct, DERP and peer relay paths separately and expire after two minutes.
- The optional `update-headplane.sh` script checks for a new image on the configured Compose tag and updates Headplane without restarting Headscale.

## Fixes

- **Check current status** now updates the **Direct UDP disabled** badge when Browser SSH sends a carriage return after each newline.

- Require two consecutive peer-probe results before sending connection path notifications, preventing transient DERP and direct-path flips from creating repeated alerts. Stable path changes are summarized every five minutes by default and repeated changes for one device pair are collapsed. Each destination can choose a longer summary window, report only direct-to-relay degradation and pause path summaries during quiet hours. Delivery retries once after a transient failure, while separate destinations keep independent queues.

- DERP checks now recognize public IPv4 addresses returned in IPv4-mapped IPv6 form by dual-stack STUN servers. Private addresses still trigger a warning.

- If the Agent keeps responding after losing its control connection, Headplane now restarts it with its saved identity after confirming 90 seconds offline in Headscale.

- MikroTik setup keeps UDP port 41641 stable across source NAT. To let one peer initiate a direct connection, enter its public IPv4 address and the receiving WAN interface. Upgrading a running client with a random port restarts that container once.
- MikroTik setup checks the client image and its startup command before attaching credentials. It can migrate a stopped legacy Headscale server container that failed with exit status 255 and now checks that the node comes online.

- Machine details now show unreported network checks as Unknown. Compatible Headscale DIY servers supply individual checks and the preferred relay even when the Agent has no network information.
- Agent sync gives newly registered temporary nodes time to connect before cleanup, preventing Browser SSH sessions from disappearing during startup.
- The Agent now checks Headscale connectivity using its actual Tailscale capability version, so newer Headscale servers can accept it at startup.
- Scheduled updates can now replace a restarting Headplane container when a new image is available. Stopped and paused containers stay untouched.
- The Compose examples now pass `PASSWORD` and `HEADPLANE_HEADSCALE__API_KEY` from the deployment environment to Headplane so password sign-in works without mounting the environment file.
- Pushing a version tag now publishes the Headplane production image for Linux AMD64 to the configured private registry under both the version and `latest` tags.
- The globe now uses Natural Earth coastlines, preserves geographical coordinates and hides far-side markers. Use Locations to supply missing device and relay coordinates in the current browser.
