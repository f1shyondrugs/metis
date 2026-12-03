# Claude Code CLI subscription login

Each **Settings → Providers → Claude Code → Official CLI login (subscription)**
connection has its own official Claude Code profile. For example, save separate
Personal and Work connections and choose the desired connection in the model
picker. Existing experimental OAuth connections are independent and unchanged.

## Sign in without SSH

1. Name the connection and select **Save and continue**.
2. Select **Open Claude Code sign-in**. A private desktop opens in a new tab.
   Use the official Claude sign-in shown by Firefox. If Anthropic offers a
   manual code fallback, enter it only in the original Claude Code terminal in
   that private desktop, never in the Metis chat or a Metis form.
3. Return to this connection and select **Check sign-in**. It checks account
   status without sending a model prompt. Repeat independently for each account.

The app never implements an OAuth callback, reads the CLI credential file, or
asks for a Claude code, password, or token. It sends a one-use display ticket to
a separate enrollment origin. That short-lived service streams the private
desktop without recording it. The original CLI and its browser complete the
loopback redirect inside the same container. The selected CLI profile alone
persists. The private desktop is destroyed on disconnect or expiry.

## Operator setup

1. Use Linux [native runtime isolation](./NATIVE-RUNTIME-ISOLATION.md) with
   non-root web and worker identities that can use the same private data root
   and profile owner. Install an unmodified official Claude Code native
   executable (v2.1.268 or newer) at a root-owned, non-group/world-writable
   canonical path under `/usr` with mode `0755`. Configure `METIS_CLAUDE_CODE_CLI` and
   `CHAT_DATA_DIR` consistently for web, worker, and the separate broker.
2. Build the enrollment image from the repository with
   `docker build -t metis-claude-enrollment services/claude-cli-enrollment`.
   Use its actual image ID (`docker image inspect --format '{{.Id}}' metis-claude-enrollment`)
   for `METIS_CLAUDE_ENROLL_IMAGE`. Export the image's packaged noVNC assets
   (from `/usr/share/novnc`, including required files from its vendor directory)
   into a root-owned, read-only host asset tree. Set its absolute path as
   `METIS_CLAUDE_ENROLL_NOVNC_ROOT`. Use a maintained browser/noVNC image.
3. Run `node services/claude-cli-enrollment/main.mjs` as a **separate trusted
   Docker operator service** from an immutable checkout with Metis dependencies.
   Use a systemd runtime directory, e.g. `RuntimeDirectory=metis-claude-enrollment`
   and `RuntimeDirectoryMode=0750`. Run the controller as root with a dedicated
   group shared only with the Metis web service, not agent accounts or general
   users. Its `control.sock` is the authorization boundary: never publish or
   proxy that socket. The public portal listens only on 127.0.0.1 at the explicit
   `METIS_CLAUDE_ENROLL_PORT`. Configure the following broker environment:

   | Environment | Purpose |
   | --- | --- |
   | `METIS_CLAUDE_ENROLL_UID`, `METIS_CLAUDE_ENROLL_GID` | Actual non-root profile owner and group; zero is rejected. |
   | `METIS_CLAUDE_CLI_SIGN_IN_URL` | Dedicated HTTPS portal origin (no path, query, credentials, or fragment), not the Metis origin. |
   | `METIS_CLAUDE_ENROLL_EGRESS_HOSTS` | Exact comma-separated HTTPS hostnames reviewed for the official Claude and intended identity-provider sign-in. No wildcards or fallback domains. |

   Publish **only the public loopback port** through an HTTPS reverse proxy for
   that exact portal origin. Forward WebSocket upgrades and `Sec-WebSocket-Protocol`
   at `/display`. Do not log request headers, WebSocket frames, or enrollment
   responses. Do not mount the Docker socket or parent profile roots into any
   desktop container. Each container runs with no external network interface;
   its only egress is a per-session CONNECT proxy to the configured public
   IPv4 HTTPS endpoints. Localhost is private to the container.
4. Configure `METIS_CLAUDE_CLI_ENROLL_SOCKET` on the Metis **web** service to the
   broker's absolute `/run/…/control.sock` and set the same HTTPS portal origin.
   The authenticated Metis route authorizes the exact owner and connection
   before issuing a short-lived display ticket. The web service never needs
   Docker privileges. A previously configured external provider portal still
   works when no managed broker socket is configured.

Each `CLAUDE_CONFIG_DIR` is
`CHAT_DATA_DIR/native-runtime/<owner-id>/claude-cli/<connection-id>`.
Only the selected profile is mounted for a turn. Native execution checks the
same executable and profile immediately before every turn; there is no fallback
to a host-wide profile, injected token, or API key. Renaming a connection retains
its profile. Deleting a connection detaches it; it does not delete CLI-owned data.
A legacy pre-release single profile is not read, migrated or deleted automatically.

The broker limits concurrent and per-owner sessions; unredeemed tickets expire
after 45 seconds. Active displays expire after five minutes, and the Docker
process has an independent hard timeout. Stage with a non-production profile and
review [Anthropic’s integration terms](https://code.claude.com/docs/en/legal-and-compliance)
before publishing the feature. An installed portal does not constitute approval.
