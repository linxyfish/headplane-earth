---
title: MikroTik RouterOS
description: Generate a RouterOS installer for a Tailscale node, a verified DERP relay or both.
---

# MikroTik RouterOS

Open **Machines → Add machine → MikroTik RouterOS** for all three modes or **Machines → DERP management → Add DERP relay** for a relay. Both entry points work without creating an auth key first. A new device needs a key during import. A relay generates its own identity on first start. Choose **Node** to join Headscale and use its advertised relays. Choose **DERP relay** to host an additional relay without creating an auth key. Choose **Node + DERP** to run both containers. All files are generated locally in the browser.

## Follow a relay installation

Open Headplane over HTTPS and select **DERP relay**. Enable **Track this export in DERP** and **Report RouterOS installation progress** before downloading the script. Tracking requires network and policy write access. Only the relay-only installer supports progress callbacks. Combined exports can still save an endpoint for manual checks.

Import the script within one hour. The router must trust the certificate for the current Headplane origin and reach the configured base path followed by `/api/derp-progress`. Forward POST requests and the Authorization and X-Derp-Stage headers without redirects. Do not log authorization headers. The script contains a short-lived bearer secret scoped to this installation. Delete both copies after import. A new installer with reporting enabled replaces the previous secret for the same endpoint.

Open **Machines → DERP management** to follow preflight, image retrieval and verification, container startup, port forwarding and completion. Only the stage and failure flag are reported. A failed callback lets installation continue. A missing or expired report leaves the actual installation state unknown. Inspect the Terminal message, `/container/print detail where name="hp-derper"` and container logs on the router. Use [public checks](/features/derp) before publishing the region.

## Prepare the router

1. Install the [container package](https://manual.mikrotik.com/docs/containers/) on RouterOS 7.24 or later. Enable containers in device mode and follow the physical confirmation procedure. Check DNS, time, outbound HTTPS and writable storage. Configure a temporary extraction directory under `/container/config` if required.
2. Set the Headscale URL to an address reachable from the containers. Replace any internal Docker hostname. Relay modes require HTTPS with a public CA and a working Headscale `POST /verify` endpoint. The relay denies new connections when verification fails.
3. Reserve `172.31.255.0/30` for a node and `172.31.255.4/30` for a relay. Check routes, forwarding and existing NAT rules, including port ranges. The installer checks local addresses, named resources and exact port conflicts. It preserves RouterOS services, firewall filters and the global registry configuration.

The script selects the mounted writable local disk with the most free space, falling back to persistent internal storage. Allow at least 256 MiB for a new node, 128 MiB for a relay or 384 MiB for both, plus space for archives and extraction.

## Register a node

Use the default Docker Hub registry for the pinned official Tailscale client. Under **Client image and direct connections**, optionally select the configured private mirror. The mirror must provide the same client image. For offline installation, upload the matching single-platform `tailscale-<arch>.tar` to Files first. The script prefers that archive and checks the image ID before attaching a key.

The node uses userspace networking. Its outbound UDP source port is pinned to 41641. Optionally forward inbound UDP 41641 from a single peer IPv4 address on a selected WAN interface. Review the two peer rules if the peer address changes. LAN routes and exit-node settings are unchanged.

For a new node, prepare a single-use, non-ephemeral auth key. The standalone installer prompts for it in Terminal. Alternatively, open **MikroTik RouterOS setup** immediately after creating a key to embed the key in the node or combined installer. A relay-only export always omits the key.

## Prepare a relay

1. Point a dedicated DNS name such as `derp.example.org` to the public HTTPS endpoint. For a reverse proxy, ensure UDP STUN for that name also reaches the selected WAN. Remove any AAAA record that cannot reach the relay. Choose a region ID and code unused in the current map. The generated code is `mt-<id>`.
2. Select **HTTPS direct** or **HTTP via proxy**. Choose the public TCP and UDP ports. **Machines → DERP management → Add DERP relay** starts with TCP 8443 and UDP 3478. The original installer defaults to TCP 443. For direct HTTPS with TCP 443, reserve both TCP 80 and 443 for Let's Encrypt and HTTPS. For direct HTTPS on another TLS port, supply a certificate as described below. The script adds IPv4 destination NAT only for local addresses on the chosen WAN. Allow the forwarded traffic to the container and configure any upstream NAT. Resolve conflicts such as WebFig before import while keeping an independent management connection. The installer does not disable management services.
3. By default, pull `docker.aab.icu/derper:v1.102.5` over HTTPS. In RouterOS **Container → Config**, set **Registry URL** to `https://docker.aab.icu` and enter a read-only username and password for the repository. Docker login on a workstation does not authenticate the router. Keep the credentials out of the script. The installer checks the registry, TLS certificate and platform-specific image ID. No relay archive is needed.
4. For a **new combined installation**, start with the selected **client** registry. After enrollment, the script pauses if the global registry differs. In a second WinBox window switch the [global registry](https://manual.mikrotik.com/docs/cli-reference/container/config/) and its credentials together to the private DERP registry, then press Enter in the original terminal. Clear credentials when switching back to a public registry. The script leaves these settings under operator control. For an existing online node, use **DERP relay** alone to add a relay.

For offline relay installation, turn on **Use a local DERP archive**, then upload the matching archive to the root of **Files** without renaming it. This bypasses the relay registry check, including the switch prompt. Client image selection is independent.

| RouterOS architecture | Archive |
| --- | --- |
| arm64, including RB5009 | `derper-arm64.tar` |
| x86_64, including 64-bit CHR | `derper-amd64.tar` |
| arm (ARMv7) | `derper-arm.tar` |
| x86 (32-bit) | `derper-386.tar` |

## Use an HTTP origin behind a reverse proxy

Select **HTTP via proxy** for a relay or a combined installation. Terminate public TLS at the proxy. Use a trusted private network for the HTTP hop. Set **Proxy source IPv4** to the single source address RouterOS sees, **Router origin TCP port** to an unused port such as 8443, and **Proxy ingress interface** to the interface facing the proxy (defaults to the WAN). The installer restricts the TCP mapping to this interface and source `/32`. Keep direct routes to the container subnet private and block untrusted access separately if routed. No TLS files are needed on the router.

For example, configure OpenResty to forward to `http://10.0.4.2:8443` when `10.0.4.2` is the router's private address. Forward the original Host, Upgrade and Connection headers over HTTP/1.1. Disable buffering and allow long-lived connections. Test that an upgrade request to `/derp` returns 101. An ordinary probe at `/derp/probe` should return 200. The installer uses `-a=:8080 -http-port=-1` and forwards the origin port to container TCP 8080. Existing TCP 80 and 443 rules remain unchanged.

Use the public HTTPS port (usually 443) in the map and checks. The proxy address and origin port stay local to the installer. Tracked exports save the protocol, so enter the private proxy details again when regenerating. Changing the tracked protocol clears old checks and progress. HTTP origins set `canport80: false`. Keep the public STUN mapping separate and preserve the source IP through NAT. The Headscale verification URL must still use HTTPS.

## Direct HTTPS with a custom public port

Choose a public TLS port such as 8443. RouterOS forwards it directly to TCP 443 on the container, leaving the existing public 80 and 443 rules untouched. The public STUN port maps to UDP 3478 on the container. The region advertises the external ports, with `canport80: false`.

Before import, obtain a trusted certificate for the relay name, for example through DNS validation. On the selected writable disk, create `hp-derp-state/certs/` and upload the PEM full chain and matching unencrypted key as `derp.example.org.crt` and `derp.example.org.key`, replacing the hostname. Restrict access to the directory and backups. The installer checks the filenames before creating either container. Derper checks the certificate at startup. Renew externally, replace both files and restart the relay. Never paste TLS keys into the form. An existing `hp-derp-root` or `hp-derp-state/derper.key` stops installation.

## Import and verify

Download the installer and, for relay modes, **Region YAML**. Upload only the installer and required images to Files. Run the command shown in the dialog in the RouterOS terminal.

| Mode | Command |
| --- | --- |
| Node | `/import file-name=headscale.rsc` |
| DERP relay | `/import file-name=derper.rsc` |
| Node + DERP | `/import file-name=headscale-derper.rsc` |

- Check `/container/print`. For a node, confirm that `mikrotik` appears online on **Machines**. Delete downloaded and uploaded copies of scripts containing secrets. After confirming persistent login, remove the `TS_AUTHKEY` entry from the `hp-ts` environment list. Restrict access to backups and state directories.
- For a relay, check the container log and request `https://derp.example.org:8443/derp/probe` (substitute the public port) from an external network using the configured DNS name. For automatic mode, allow time for the first certificate. Confirm STUN reachability from outside. A running process alone cannot confirm certificate issuance or client admission.
- On a supported server use **Machines → DERP management → Publish to DERP Map** after verifying the relay. Review the confirmation and check the region on a client. This updates the policy without restarting the server.
- Alternatively, mount the downloaded YAML on the **Headscale server**. Append its path to the existing `derp.paths` list and preserve existing URLs, paths and embedded regions. For example, for region 900 add the following entry under the existing `derp` section.

~~~yaml
derp:
  paths:
    - /etc/headscale/derp-900.yaml
~~~

For the YAML method, restart Headscale after updating its configuration. Run `tailscale netcheck` on a registered client and check that the region appears with a latency. Confirm relay connectivity with a peer before removing any fallback relays. The installer never edits the server automatically.

## Recover from an interrupted installation

The combined installer checks local relay prerequisites, registers or reuses the node, then checks the relay source and installs the relay. Changes are incremental. If only the relay fails, keep the running node and use relay-only mode after reviewing partial resources. A second relay installation stops if the named resources or directories already exist. Check `hp-derper`, its NAT rules, `hp-derp-veth`, the `hp-derp` mount, and the `hp-derp-root` and `hp-derp-state` directories. Preserve the state directory containing the identity and certificates. Preserve `hp-ts-state` for the node.

## Build relay archives

Run `python3 scripts/build-derper-images.py` from the Headplane checkout on Debian or Ubuntu with Go, Python and ca-certificates. The script writes single-platform Docker save archives under the workspace's versioned dist directory. The bundled archives use Go 1.27.3 and the enabled Mozilla roots from Ubuntu ca-certificates 20260816ubuntu0.24.04.2. A different toolchain or CA bundle can change the image IDs. Review the output and update the pinned OCI config digests in the deployment generator before distributing a rebuilt set.