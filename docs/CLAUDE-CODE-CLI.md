# Claude Code CLI subscription login

Each **Settings → Providers → Claude Code → Official CLI login (subscription)**
connection has its own official Claude Code profile. For example, save separate
Personal and Work connections and choose the desired connection in the model
picker. This is the default for new Claude Code connections. Experimental OAuth
remains selectable, and existing connections keep their saved authentication method.

## Sign in with your own browser and a one-time code

1. In **Add provider**, select **Claude Code**. This opens the
   authentication method picker. **Claude Code CLI** is the default;
   **OAuth (experimental)** is an alternative. Choose **Connect and sign in**
   to start the CLI flow. Selecting the provider or opening Settings alone
   does not start it. You can rename the connection later. If the server cannot start enrollment, Metis
   shows the reason instead of saving a new connection. An existing connection
   has an **Open Claude Code sign-in** action; do not delete it to retry.
2. A private sign-in tab opens. If pop-ups are blocked, choose **Open private sign-in tab** in Settings. Copy the address printed by the CLI using **Copy sign-in link** (or the browser’s Copy command if clipboard access is unavailable). Check the destination and open it in your own browser.
3. Paste the returned code in the masked field **in the private sign-in tab** and choose **Send code to CLI**. It goes to the same running CLI with a single Enter, not to chat or provider settings. Expand **Full CLI terminal** for interactive choices or manual entry. Return to the connection and select **Check sign-in**.

The prepared Linux path needs no SSH, Docker, extra public hostname or separate
browser on the server. Metis relays the official login terminal, without saving
terminal input or output. The original CLI performs the authorization and keeps
its credentials in the selected connection's private profile.

## Models shown for an official CLI connection

After verification, the picker requests the model choices from the CLI in that
connection's own profile. **Refresh models** reads them again immediately. A
model that disappears is not replaced by a built-in catalog entry. CLI choices
can be aliases: Metis sends the CLI's actual choice rather than guessing a
version from its display name. Different connections can show different lists.
If the CLI advertises an explicit range of effort levels, the composer
shows them under **Thinking** for that model. Metis never guesses a default
or applies a level not advertised by that connection.

This reads initialization metadata, not a chat completion. A listed model is
not proof that an inference will succeed or that its cost is included in the
subscription. Updating the web application alone does not upgrade an older
native helper: install the matching native Claude helper as described in
[Native Linux Claude provisioning](./CLAUDE-NATIVE-INSTALL.md).

The **Usage** control shows plan windows only if the prepared native CLI
returns structured quota for that profile. When only a reset time was
reported, Metis displays it without guessing a percentage. If the account
quota query is unavailable, an unexpired reset time reported during an
existing Claude Code request can still be shown for the same connection only.
Metis does not make a model request to get the numbers, and shows why numbers
are unavailable rather than a zero balance.

**Speed → Fast** appears only after the prepared Claude Code runtime confirms
both the signed-in connection and the model. Standard is the default.
Fast consumes Anthropic usage credits and is never enabled in your Claude
account by Metis. On an explicit Fast run, Metis checks availability again and
waits until the official CLI confirms activation before sending the prompt;
it does not silently send the prompt at standard speed. A CLI probe does not
send a model prompt or use usage credits.

## Native Linux installation

The native systemd installer prepares a **Claude-only** Unix socket and service
identity. A connection to the socket starts the unprivileged process on demand;
an idle socket, with no running Claude process, is normal. The verified official
Linux CLI runs inside Bubblewrap for login, subscription checks and chat turns.
The sandbox sees its own profile, not the host workspace or other accounts.
Chat tools still run through the authenticated Metis MCP gateway under the
mapped account. Other providers and the global native isolation setting do not
change. Installing a service never connects an Anthropic account.

The built-in terminal uses the existing Metis HTTPS origin (localhost HTTP is
also supported). A single-use invitation expires in 45 seconds. The session
is authorized for the exact owner and connection and ends on disconnect or
after five minutes. The terminal display is sandboxed with an opaque origin:
it cannot access application cookies or the network. The browser sends keystrokes
only to the authorized CLI session. Operator-configured external sign-in portals
continue to use their separate HTTPS origins. The bundled external terminal portal gets the guide when its own service assets are updated; a web A/B switch does not install an external service or change a custom portal.

An older updater cannot run a provisioning hook it does not contain. On an
existing installation that has not yet provisioned this service, an operator
must run the verified repair/provisioning step rather than starting a root
shell from the provider screen. Stable updates driven by the new runner check
the service before stopping any application service.

## Explicit external portal / Docker mode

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

In this explicit external-portal deployment, each `CLAUDE_CONFIG_DIR` is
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
