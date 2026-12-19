---
title: Password authentication
description: Sign in with a shared administrator password configured through environment variables and keep the Headscale API key on the server.
---

# Password authentication

Set a password via environment variables for a single shared administrator
login. Anyone with the password has the same access as someone signing in with
a Headscale API key. For [Browser SSH](/features/ssh#password-sign-in), configure a dedicated
Headscale user with `server.password_ssh_user_id`. All password sessions
share this identity. For individual accounts and roles, use
[single sign-on](/features/sso).

## Set up password sign-in

1. Create a [server API key](/configuration/api-keys#the-servers-key) on the
   Headscale host:

   ```sh
   headscale apikeys create --expiration 365d
   ```

2. For local development, put the password in `.env` in the working directory.
   The test harness supplies its own Headscale API key. Run
   `pnpm harness up homelab --headplane` without repeating the password.

   ```dotenv
   PASSWORD="your-strong-password"
   ```

   For a separate Headscale server, configure `headscale.api_key` or add
   `HEADPLANE_HEADSCALE__API_KEY` to the file. Restrict access to the file,
   keep it out of source control and use quotes for spaces and `#`.
   For Browser SSH add `HEADPLANE_SERVER__PASSWORD_SSH_USER_ID` with the ID
   of a dedicated user. Headplane reads only these login settings and the two
   prefixed password names below. Explicit process variables and YAML settings take priority
   over local file defaults. Set `HEADPLANE_ENV_FILE` to select another file.
   The bare `PASSWORD` name is recognized only inside that file.

   In production, set `HEADPLANE_PASSWORD` and `HEADPLANE_HEADSCALE__API_KEY`
   in the service environment. Serve the dashboard over [HTTPS](/configuration/tls)
   and keep a random, private `server.cookie_secret`.

   `HEADPLANE_SERVER__PASSWORD` is also supported and takes precedence over
   `HEADPLANE_PASSWORD` if both are set. Numeric or boolean-like values (for
   example `123456`) are preserved as strings.

   When managing secrets as mounted files instead of environment variables, use
   `server.password_path` (or `HEADPLANE_SERVER__PASSWORD_PATH`) together with
   `headscale.api_key_path` (or `HEADPLANE_HEADSCALE__API_KEY_PATH`). An empty
   or multi-line password, or a missing server API key, prevents startup.

3. Restart Headplane and sign in with the password. Password mode rejects API
   key submissions and existing API key sessions. The browser receives only a
   signed, HTTP-only opaque session cookie; the password and Headscale API key
   stay on the server.

## Docker Compose

Use the supplied Compose example with a Headplane image that supports password
sign-in. Put the following settings in the deployment project's private `.env`
file alongside the registry prefix. Replace both placeholders. Omit the API key
line if the mounted configuration already sets `headscale.api_key` or
`headscale.api_key_path`.

```dotenv
PASSWORD='replace-with-a-strong-password'
HEADPLANE_HEADSCALE__API_KEY='replace-with-the-server-key'
```

Compose uses `.env` for interpolation. The example maps `PASSWORD` to
`HEADPLANE_PASSWORD` inside Headplane. An exported shell variable named
`PASSWORD` takes precedence over the file. Unset it before deployment if it
belongs to another service. Leave password settings unset for API key sign-in.
An explicitly empty password prevents startup.

After updating the active Compose file or credentials, recreate Headplane
from the deployment directory with Headscale already running.

```sh
docker compose up -d --no-deps --force-recreate headplane
```

A container restart keeps the previous environment. Open the login page in a
new tab and check for the password field.

## Changing the password

Update the password in the active file or service environment and restart
Headplane. Changing or enabling the password invalidates all existing Headplane
session cookies, including SSO cookies. Keep the same password on all replicas.

## Sign-in policy and rate limits

With no password configured, existing API key sign-in works as before.
Configured JWT, proxy and OIDC authentication remain available. When
`oidc.disable_api_key_login` is true and SSO is ready, Headplane requires SSO.
During an SSO outage the fallback form accepts only the configured password.

Each Headplane process limits failed password checks to five per direct client
address and 30 in total over a rolling minute. Clients behind one reverse proxy
share its address limit; forwarded IP headers are ignored for password attempts.
After a rate-limit response, wait one minute before trying again.

Sessions expire after `server.cookie_max_age` seconds. Rotate the server API
key before it expires. If reverting back to API key sign-in, rotate
`server.cookie_secret` so cookies issued before password mode was enabled
cannot be reused.
