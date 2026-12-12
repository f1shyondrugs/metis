# Metis AI deployment notes

Keep deployment-specific URLs, credentials, host paths, and tokens **outside**
the repository. Use the private deployment environment to provide:

- `AI_CHAT_SECRETS_KEY`
- `CHAT_PASSWORD`
- `MCP_BEARER_TOKEN`
- `AI_CHAT_ROOT`
- `AI_CHAT_MCP_STATE_DIR`
- `AGENT_CWD`

Cursor credentials are configured per user in Settings → Providers and are
stored encrypted with `AI_CHAT_SECRETS_KEY`. Cursor uses its SDK connection
directly; there is no global Cursor API-key fallback or configurable base URL.

Build and run the application with the package manager configured for the
deployment (`pnpm`).

## Local service ports

Set the app listener with `PORT` (default 3100) and the standard MCP gateway
listener with `MCP_PORT` (default 8787). Configure `MCP_PUBLIC_URL` only if a
different advertised origin is needed. A separately managed reverse proxy
still needs to route to the selected app port.

For local services, set `METIS_SEARCH_PORT` (8888), `METIS_SCRAPER_PORT` (8890)
and `METIS_CONTEXT_HUB_PORT` (18083). The gateway and app derive loopback
targets from these values. `MCP_LOCAL_SEARCH_URL`, `MCP_LOCAL_SCRAPER_URL`,
`MCP_LOCAL_SCRAPER_SEARCH_URL` and `CONTEXT_HUB_URL` deliberately override
the derived targets; remove old explicit overrides to use port-only settings.
Search and Context Hub deployments outside this repo still have to listen on
the configured ports.

For the dedicated scraper unit, the operator runs
`node scripts/render-scraper-network-env.mjs /path/to/.env` and installs the
output as the root-owned `/etc/metis-scraper/network.env` before restarting
that unit in a maintenance window. The renderer exports **only** the validated
IPv4 loopback host and port. Never point the scraper's EnvironmentFile at the
full app .env. Regenerate the allowlist when changing the scraper settings.

Dedicated A/B/ingress deployments have their own operator-approved port
admission and health checks. Do not equate changing the app .env with a live
port migration: update the matching enrolled reverse-proxy upstream and check
the selected MCP endpoint first. Protected credential and console services
use Unix sockets, not TCP ports.

## Before an A/B update

The direct A/B updater (kept outside the repository) copies only a fixed file
allowlist plus `services/browser-login/` and type-checks that copy. An import that
leaves this set stops the update at credential staging, after the build. Before
running `update <git-ref>`, check a clean checkout of exactly that commit (with
`node_modules` installed):

```bash
bash scripts/verify-credential-staging.sh
```

Continue only on exit code 0. The script writes only to a temporary directory.
If the updater's `MODULAR_CREDENTIAL_FILES` list changes, update the copy in
this script and in `tests/credential-staging-closure.test.mjs`.

## MCP gateway

The gateway module is `packages/mcp-gateway/`.

`.env.example` defaults: `MCP_PORT=8787`, bind localhost. A live host may use a
different `MCP_PORT`.

**Do not treat localhost as authentication.** Unauthenticated requests,
including from `127.0.0.1`, are rejected. Callers need `MCP_BEARER_TOKEN` or a
signed Metis session. `upsert` / `set_mcp_server_enabled` /
`provision_registry_server` require `userId`. See
[PRODUCTION-AUDIT.md](./PRODUCTION-AUDIT.md) and [SECURITY.md](../SECURITY.md).

Set `MCP_PORT`, `MCP_PUBLIC_URL`, and `MCP_BEARER_TOKEN` only in the private
environment.

## Advanced server options

Host administrators can open **Settings → Admin → Server Variables → Advanced Options**
to set bounded browser/PDF limits, worker scheduling and retry defaults, provider
silence timeouts, and feature defaults. These supported values use a validated,
revisioned settings record rather than modifying the environment or rewriting
deployment files. Clearing a field restores inheritance: explicit server option,
then the corresponding environment setting, then the built-in default.

New browser/PDF reservations and worker checks, new job attempts and new
provider runs read current options. Existing reservations are not evicted,
running attempts retain their budgets, and explicit account feature preferences
continue to take precedence. No service is restarted by saving. Apply this
behavior only to services running a version that supports these options.

Ports, credentials and keys, trusted origins and proxy policy, and operating
system identities are not offered as arbitrary variables in this form. Worker
slot count is also separate from these live defaults because admission and
delegation must agree on capacity. The verified public share address in the
parent pane does not change sign-in access or network settings.

## Security checklist

- Never commit `.env`, tokens, chat passwords, databases, logs, or `data/`.
- Rotate any credential that was ever present in a repository or log.
- Review shell, filesystem, Docker, systemd, and remote desktop tools before
  enabling them in a public deployment.
- Optional and remote MCP servers are disabled by default.
- Configure `AI_CHAT_TRUSTED_PROXIES` with only controlled reverse-proxy peer
  IPs/CIDRs (for local Nginx: `127.0.0.1,::1`). Otherwise forwarding headers are
  ignored and login/share limits use the actual socket peer. Exclude direct
  public access to the backend and make the proxy overwrite forwarding headers.
- The legacy `x-chat-password` / `x-chat-username` path is off unless
  `CHAT_LEGACY_HEADER_AUTH=true`.

## WebSocket browser server

The production start command is `pnpm start`, which runs `tsx server.mjs` so
the browser preview can use the authenticated WebSocket endpoint at
`/api/browser/stream`. If systemd starts Next directly, point `ExecStart` at
the package start command (or `tsx <install-dir>/server.mjs`) before reloading
the service. Do not expose the WebSocket endpoint without the same
authenticated reverse-proxy boundary as the application.

The generic Nginx template is `deploy/nginx/metis-ai.conf.template`. Replace
`YOUR_DOMAIN` and `YOUR_PORT` for the local deployment; never copy a host's
systemd unit or Nginx file unchanged to another machine.

## Live note editing

Notebooks use the same authenticated custom server for live editing at
`/ws/notes`. Forward WebSocket upgrades for this path through
the existing app proxy. Start with `pnpm start`, not `next start`.

Opening a note joins its live document automatically. Accepted members of its
shared project can edit together; private notes remain account-only and public
share links remain read-only. Presence and cursors show current participants.
Both Blocks and Markdown modes edit the same Yjs document. The server validates
and atomically stores updates with canonical Markdown in SQLite before broadcasting.
Local IndexedDB drafts merge after reconnect. External tool/API content replacements
start a new document generation; stale editors stop and offer draft download and
reconnect instead of overwriting the replacement. Back up the database, including
the `note_collaboration` table, to retain live editing history.

File options → Spellcheck selects a browser dictionary language or Off. The
choice is local to the signed-in account on that browser. Available spelling
suggestions depend on the browser's installed dictionaries.

## systemd

Live units (`metis-ai`, `metis-ai-worker`, `metis-ai-mcp`) must **not** be
stopped as a side effect of a test or docs change. Restart only on explicit
operator request. P1-5 cgroup limits are live since 11 Sep 2026 16:33 CEST:
app 2G/512, worker 6G/1024, mcp 1G/256.

## Local tool resource isolation

On systemd Linux hosts the gateway launches local child commands in unique
`metis-tool-<uuid>.scope` units. This includes `execute_command`, `verify_work`
and helper processes using the shared spawn path. A child OOM therefore affects
its invocation, not the gateway service and its other transports. Remote-device
execution policy and non-systemd platforms retain their existing behavior.

Scopes preserve the existing mount namespace, cwd, environment and stdio; they
are not a replacement for account/OS sandboxing. Root gateways pass a mapped
UID/GID to the trusted scope launcher, which drops supplementary groups before
executing the command. Non-root gateways use their user manager and require a
working user bus. Scope-manager failure is reported; no unbounded retry follows.

Startup configuration: `METIS_TOOL_MEMORY_MAX_MB` (default one quarter of host
RAM, bounded to 128–8192 MiB), `METIS_TOOL_CPU_QUOTA_PERCENT` (default 200),
and `METIS_TOOL_TASKS_MAX` (default 512). Each scope is also bounded by the
invocation timeout; timeout/completion cleanup targets only that invocation's
unit and descendants. Set host-appropriate limits for concurrent work; these are
per-invocation limits, not an aggregate host scheduler.

Verify with `METIS_TEST_SYSTEMD_SCOPES=1 node --test tests/resource-scope*.test.mjs`
in a separate bounded test unit. The opt-in real tests deliberately exhaust a
96 MiB child scope and check that the gateway can handle its next command.
Do not run an unbounded OOM test in the production gateway's cgroup.
Deploy a new gateway for new sessions and retain existing gateways/transports
until their running jobs finish; restarting an old gateway is not a safe rollout.

## Secure first-run and upgrades

Read `CHAT_DATA_DIR/setup-token` locally for the first account. The Linux
installer prints the exact `sudo cat <data dir>/setup-token` command below the
open URL. Only on an interactive terminal (stdout and stderr are TTYs, no
`--non-interactive`, `CI` unset, no `--no-token-print`) it additionally shows the
one-time token, written directly to `/dev/tty` and never to stdout, stderr, a
log or the journal. No token is returned by HTTP or printed in logs. An explicit random `AI_CHAT_SETUP_TOKEN`
may be supplied instead. Existing accounts do not need a new bootstrap token.
If all accounts are deleted after bootstrap, the consumed token remains invalid;
restore/recover accounts through operator access rather than reopening setup.

Native Unix installers and the runtime default to `AI_CHAT_ALLOW_ROOT_AGENTS=true`.
The first admin can bind the root OS user to a workspace inside its home without
an additional installer prompt or flag. `--deny-root-agents` disables root
execution; `--allow-root-agents` enables it again. Both flags override the previous
setting during an upgrade; without either flag, the existing setting survives.
Use separate unprivileged OS users with nonoverlapping, user-owned workspaces.
On Linux, the workspace root may grant its group read/search access (for
example, `0750` or `0700`); group writes (including through the POSIX ACL mask)
and access by others are not allowed at the workspace root. Effective access
to another mapped workspace or Metis service data is still checked separately.
Unsafe nonadmin mappings reject creation, updates and execution. Other Unix
platforms still require a private workspace; Windows nonadmin runs fail closed.
An app role alone does not provide an OS sandbox. On native Linux, ordinary
agent file/command tools and the local text file editor use the mapped OS
identity's access. The workspace is the default working directory, not a file
permission boundary or a grant. For example, an unprivileged user can read
world-readable system files, but cannot write protected files. An explicitly
authorized root mapping uses root's access, subject to the host and tool
policies. Set the workspace to a dedicated directory so relative outputs land
there. If an account intentionally uses the filesystem root as its workspace,
native Linux agent calls to `execute_command` must specify an absolute `cwd`,
and `write_file` rejects relative paths that would write directly in the root.
Use a dedicated task directory for outputs. Explicit absolute paths still follow
the mapped Linux identity and tool approvals. Docker, development sandboxes,
browser and remote-device sessions, and file sharing/downloads retain their
separate boundaries.

Use `pnpm start`/`tsx server.mjs` for socket identity and WebSockets. Direct
`next dev`/`next start` cannot provide authenticated socket metadata and use a
conservative shared rate-limit bucket. For multiple app processes add a shared
proxy/WAF limiter; the in-process counters are bounded but are not distributed.
