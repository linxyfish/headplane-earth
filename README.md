# Headplane

> A feature-complete web UI for [Headscale](https://headscale.net)

<picture>
    <source
        media="(prefers-color-scheme: dark)"
        srcset="./docs/assets/preview-dark.png"
    >
    <source
        media="(prefers-color-scheme: light)"
        srcset="./docs/assets/preview-light.png"
    >
    <img
        alt="Preview"
        src="./docs/assets/preview-dark.png"
    >
</picture>

Headscale is the de-facto self-hosted version of Tailscale, a popular Wireguard
based VPN service. By default, it does not ship with a web UI, which is where
Headplane comes in. Headplane is a feature-complete web UI for Headscale, allowing
you to manage your nodes, networks, and ACLs with ease.

Headplane aims to replicate the functionality offered by the official Tailscale
product and dashboard, being one of the most feature complete Headscale UIs available.
These are some of the features that Headplane offers:

- Machine management, including expiry, network routing, name, and owner management
- Access Control List (ACL) and tagging configuration for ACL enforcement
- Support for OpenID Connect (OIDC) as a login provider
- The ability to edit DNS settings and automatically provision Headscale
- Configurability for Headscale's settings

## Deployment

Refer to the [website](https://headplane.net) for detailed installation instructions.

## Versioning

Headplane uses [semantic versioning](https://semver.org/) for its releases (since v0.6.0).

### Publish to a private registry

Set these repository secrets under **Settings → Secrets and variables → Actions**.

| Secret | Value |
| --- | --- |
| `DOCKER_REGISTRY_URL` | Registry host with optional port and namespace, e.g. `registry.example.com:5000/team`. Omit the URL scheme and trailing slash. |
| `DOCKER_REGISTRY_USERNAME` | Registry account with push access to the `headplane` repository. |
| `DOCKER_REGISTRY_TOKEN` | Access token for that account. |

Push a new version tag on the commit to publish. For example, to release 0.8.4 from `main`, run

```sh
git push origin main
git tag v0.8.4 main
git push origin v0.8.4
```

Only the tag push starts [docker-publish](.github/workflows/docker-publish.yml).
It builds the `linux/amd64` production image and publishes `headplane:0.8.4` and
`headplane:latest` under the configured registry prefix. Every matching `v*` tag,
including a pre-release, updates `latest`. Set `DOCKER_REGISTRY_URL` to the same
prefix in the [Compose environment](docs/app/docker-compose.yaml) or pin a version
in the Compose file.

### Password sign-in with Compose

Use the [Compose example](docker-compose.example.yaml) with a Headplane image
that supports password sign-in. Set `PASSWORD` in the deployment project's private
`.env` file. Provide a server key through `headscale.api_key`, `headscale.api_key_path`
or `HEADPLANE_HEADSCALE__API_KEY`. Recreate only Headplane after changing the
settings. See [password authentication](docs/features/password-auth.md#docker-compose).

### Schedule Headplane updates with Compose

Run [update-headplane.sh](docs/app/update-headplane.sh) on the deployment host
with Bash, Python 3, `flock` and Docker Compose with `up --wait` support. Use the
same account for `docker login` and the scheduled task. Keep the registry prefix in
the project's Compose environment. Set `HEADPLANE_CONTAINER` to the container name
if several projects have a `headplane` service.

Run `bash update-headplane.sh` to verify the existing container, project and
image reference locally. Schedule `bash /absolute/path/update-headplane.sh --apply`
to pull the configured tag and recreate only Headplane when the image ID changes.
A restarting container can receive a new image. If the image is unchanged and
Headplane is still restarting, the task reports failure and prints the command
to inspect its logs. Stopped and paused containers stay untouched. The task
reports image or health check failures without rolling back automatically.

## Contributing

Headplane is an open-source project and contributions are welcome! If you have
any suggestions, bug reports, or feature requests, please open an issue. Also
refer to the [contributor guidelines](./.github/CONTRIBUTING.md) for more info.

---

<picture>
    <source
        media="(prefers-color-scheme: dark)"
        srcset="./docs/assets/acls-dark.png"
    >
    <source
        media="(prefers-color-scheme: light)"
        srcset="./docs/assets/acls-light.png"
    >
    <img
        alt="ACLs"
        src="./docs/assets/acls-dark.png"
    >
</picture>

<picture>
    <source
        media="(prefers-color-scheme: dark)"
        srcset="./docs/assets/machine-dark.png"
    >
    <source
        media="(prefers-color-scheme: light)"
        srcset="./docs/assets/machine-light.png"
    >
    <img
        alt="Machine Management"
        src="./docs/assets/machine-dark.png"
    >
</picture>

> Copyright (c) 2025 Aarnav Tale
