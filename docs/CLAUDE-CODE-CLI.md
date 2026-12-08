# Claude Code CLI subscription login

Each **Settings → Providers → Claude Code → Official CLI login (subscription)**
connection has its own official Claude Code profile. For example, save separate
Personal and Work connections and choose the desired connection in the model
picker. This is the default for new Claude Code connections. Experimental OAuth
remains selectable, and existing connections keep their saved authentication method.

## Sign in with your own browser and a one-time code

1. In **Add provider**, select **Claude Code**. This selection starts the
   official CLI sign-in immediately. Opening Settings alone does not. You can
   rename the connection later. If the server cannot start enrollment, Metis
   shows the reason instead of saving a new connection. An existing connection
   has an **Open Claude Code sign-in** action; do not delete it to retry.
2. A private sign-in tab opens. If pop-ups are blocked, use the link in the
   settings panel. In terminal mode, open the link printed by the official CLI
   in **your own browser** and sign in to Anthropic there.
3. When Anthropic displays a one-time code, paste it only at the original
   Claude Code prompt in the private terminal. Never paste the code into
   Metis chat or a provider settings field. Finish the CLI login, return to the
   connection, and select **Check sign-in**.

There is no SSH or browser installation on the server for this mode. The broker
streams the CLI's PTY without interpreting it or recording a transcript. Metis
does not run an OAuth callback, exchange or store authorization codes, or read
CLI credentials. The original CLI keeps its credentials in the selected profile.
The default terminal mode uses a small CLI-only container, not Firefox, VNC or
a graphical desktop. The isolated desktop remains an explicit operator option
for flows that cannot return an out-of-band code.

## Operator setup

A saved connection, a reachable enrollment broker, and a verified Claude
subscription are three different states. Only **Check sign-in** verifies the
subscription. A new connection stays in Settings for retries but offers no chat
models until its sign-in has been verified. Portal unavailability need not
invalidate an already signed-in profile.

On a legacy root-run installation, do not switch on `METIS_NATIVE_ISOLATION`
alone. This setting affects other native providers, requires non-root service
identities, and cannot use the filesystem root as an isolated workspace. Stage
the documented isolation prerequisites before changing a running installation.

1. Use Linux [native runtime isolation](./NATIVE-RUNTIME-ISOLATION.md) with
   non-root web and worker identities that can use the same private data root
   and profile owner. Install an unmodified official Claude Code native
   executable (v2.1.268 or newer) at a root-owned, non-group/world-writable
   canonical path under `/usr` with mode `0755`. Configure `METIS_CLAUDE_CODE_CLI`
   and `CHAT_DATA_DIR` consistently for web, worker, and the separate broker.
2. Build the terminal image:
   `docker build -f services/claude-cli-enrollment/Dockerfile.terminal -t metis-claude-enrollment-terminal services/claude-cli-enrollment`.
   Use its actual image ID for `METIS_CLAUDE_ENROLL_IMAGE`.
   The portal serves Metis's existing `@xterm/xterm` browser assets from the
   broker checkout; use `METIS_CLAUDE_ENROLL_XTERM_ROOT` only if they are staged
   in a different immutable directory.
3. Run `node services/claude-cli-enrollment/main.mjs` as a **separate trusted
   Docker operator service** from an immutable checkout with Metis dependencies.
   Use a systemd runtime directory, e.g. `RuntimeDirectory=metis-claude-enrollment`
   and `RuntimeDirectoryMode=0750`. Run the controller as root with a dedicated
   group shared only with the Metis web service, not agent accounts or general
   users. Its `control.sock` is the authorization boundary: never publish or
   proxy that socket. The public portal listens only on 127.0.0.1 at the explicit
   `METIS_CLAUDE_ENROLL_PORT`.

   | Environment | Purpose |
   | --- | --- |
   | `METIS_CLAUDE_ENROLL_MODE` | Defaults to `terminal`. Change only if intentionally using the desktop fallback. |
   | `METIS_CLAUDE_ENROLL_UID`, `METIS_CLAUDE_ENROLL_GID` | Actual non-root profile owner and group; zero is rejected. |
   | `METIS_CLAUDE_CLI_SIGN_IN_URL` | Dedicated HTTPS portal origin (no path, query, credentials, or fragment), not the Metis origin. |
   | `METIS_CLAUDE_ENROLL_EGRESS_HOSTS` | Exact comma-separated HTTPS hostnames reviewed for the official CLI. The user’s browser visits identity-provider sites directly. No wildcards or fallback domains. |

   Publish **only the public loopback port** through HTTPS for that exact
   portal origin. Forward WebSocket upgrades and `Sec-WebSocket-Protocol`
   at `/display`. Do not log request headers, WebSocket frames, or enrollment
   responses. Do not mount the Docker socket or parent profile roots into
   enrollment containers. Their only external egress is the session's CONNECT
   proxy to configured public IPv4 HTTPS endpoints.
4. Configure `METIS_CLAUDE_CLI_ENROLL_SOCKET` on the Metis **web** service to the
   broker's absolute `/run/…/control.sock` and set the same HTTPS portal origin.
   The authenticated Metis route authorizes the exact owner and connection
   before issuing a short-lived display ticket. The web service never needs
   Docker privileges. An external provider portal still works when no managed
   broker socket is configured.

The previous remote Firefox desktop can be used by opting in to
`METIS_CLAUDE_ENROLL_MODE=desktop`, selecting the image built from the original
`services/claude-cli-enrollment/Dockerfile`, and setting
`METIS_CLAUDE_ENROLL_NOVNC_ROOT` to that image’s packaged noVNC assets on the host.

Each `CLAUDE_CONFIG_DIR` is
`CHAT_DATA_DIR/native-runtime/<owner-id>/claude-cli/<connection-id>`.
Only the selected profile is mounted for a turn. Native execution checks the
same executable and profile immediately before every turn; there is no fallback
to a host-wide profile, injected token, or API key. Renaming a connection retains
its profile. Deleting a connection detaches it; it does not delete CLI-owned data.
A legacy pre-release single profile is not read, migrated or deleted automatically.

Unredeemed tickets expire after 45 seconds. Active sessions expire after five
minutes, and the container has an independent hard timeout. Stage with a
non-production profile and review [Anthropic’s integration terms](https://code.claude.com/docs/en/legal-and-compliance)
before publishing the feature. An installed portal does not constitute approval.
