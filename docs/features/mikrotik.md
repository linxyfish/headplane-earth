---
title: MikroTik RouterOS
description: Download a RouterOS script when creating a Headscale auth key and register a Tailscale container on a MikroTik device.
---

# MikroTik RouterOS

The script registers a userspace Tailscale container named `hp-tailscale` with the device hostname `mikrotik`. It creates a dedicated VETH, source NAT for the container, and a persistent state mount. It leaves RouterOS management services, LAN routes and exit-node settings unchanged. Reaching the router or LAN through this node requires separate routing or service configuration.

## Prepare RouterOS

1. Install the [container package](https://manual.mikrotik.com/docs/containers/) for RouterOS 7.24 or later and enable containers in device mode. Follow the device's physical confirmation procedure. Configure working DNS and a writable disk with enough space for extraction, the container and its state. Set the extraction directory under `/container/config` if needed.
2. Check that `172.31.255.0/30` is unused and that forwarding rules allow outbound access from `172.31.255.2`. The script adds no inbound allow rules.
3. Choose a trusted image. The selected image receives the key. RouterOS uses [one global registry configuration](https://manual.mikrotik.com/docs/cli-reference/container/config/). The script checks it before creating resources and leaves credentials and the registry URL unchanged.

- **Private registry** (default). Configure `https://docker-hk.aab.icu` and read-only pull credentials under **Container → Config**. RouterOS pulls `headscale:latest` from that host. The image must include the [Tailscale Docker client](https://tailscale.com/docs/features/containers/docker), including `/usr/local/bin/containerboot`, `tailscale` and `tailscaled`. A stock Headscale server cannot join with a pre-auth key. See the build option below.
- **Official Tailscale image**. Use the default Docker Hub registry or `https://registry-1.docker.io` and turn on **Use the official Tailscale image**. Keep private registry credentials separate. Use this option when the private tag still contains only the server.

## Automatic storage selection

The script reads [mounted disks](https://manual.mikrotik.com/docs/cli-reference/disk/) at import time and uses the actual mount point of the writable local disk or partition with the most free space. It skips read-only disks, network mounts and RAM disks. With no eligible disk it uses internal persistent storage, under `flash/` when present or directly under Files otherwise.

The script prints both paths and creates dedicated `hp-ts-root` and `hp-ts-state` directories at that root. It stops before adding network resources if either path exists or available storage is below the estimated minimum (384 MiB for the private image, 128 MiB for the official client). Allow additional space for extraction and updates. It never partitions or formats a disk.

## Register a device

1. Open **Settings → Auth keys → Create key**. Prefer a single-use key and leave **Ephemeral** off for a persistent device.
2. Expand **MikroTik RouterOS setup** in the success dialog before closing it. Confirm the Headscale URL. The URL defaults to `headscale.public_url` or `headscale.url`. Replace any internal Docker hostname with a reachable HTTPS address trusted by the container. RouterOS selects storage during import.
3. Download `headscale.rsc` and upload it to the root of **Files**. The browser generates the file locally. Treat it as a plaintext key. Avoid verbose imports or sharing terminal output.
4. Run the following in the RouterOS terminal.

```routeros
/import file-name=headscale.rsc
```

5. Check `/container/print` and confirm the device is online on **Machines**. A start request alone does not confirm registration. Delete the uploaded script and its downloaded copy. The `hp-ts` environment list also holds the key. After a successful persistent login, remove its `TS_AUTHKEY` entry. Restrict access to backups, exports and the state directory.

The script waits up to ten minutes for image extraction. If setup fails, inspect the registry, available disk space, certificates and DNS. It will stop on a second import if named resources or data directories already exist. Review the `hp-tailscale` container, NAT rule, `hp-veth` interface and address, `hp-ts` mounts and environment, and the disk's `hp-ts-root` and `hp-ts-state` directories before retrying. Preserve the state directory to retain a registered device's identity.

## Build a compatible private image

The optional `Dockerfile.mikrotik` adds three Tailscale binaries to a pinned server image for amd64 and arm64. Normal deployments still run `headscale serve`. Only the RouterOS script overrides the entry point. For a different server release, pass a trusted server-only digest with `--build-arg HEADSCALE_IMAGE=...`.

Build a local candidate from the Headplane checkout and verify both programs.

```sh
docker build -t headplane-mikrotik:local - < Dockerfile.mikrotik
docker run --rm headplane-mikrotik:local version
docker run --rm --entrypoint /usr/local/bin/tailscale headplane-mikrotik:local version
```

Use the registry's release workflow to publish a tested multi-platform candidate and promote it to `docker-hk.aab.icu/headscale:latest` only after verifying existing server deployments and retaining a rollback digest. Building Headplane or downloading the script does not publish or replace that tag.
