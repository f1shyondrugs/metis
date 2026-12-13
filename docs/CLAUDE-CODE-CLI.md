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

## Experimental OAuth from another computer

Prefer **Claude Code CLI**. If you choose **OAuth (experimental)** and your browser runs on a different
computer than the Metis server, the sign-in works in three steps:

1. Choose **Open sign-in page** and log in with Claude.
2. Your browser may then show a page that cannot be reached, such as "localhost refused to connect". That is
   expected: the return address points at the Metis server, not at your computer.
3. Copy the **full address** from the address bar (it starts with `http://localhost`) and paste it into the
   field in Metis, then choose **Submit**. You have 5 minutes; after that the sign-in ends with a clear message.

The sign-in uses one fixed callback port on the Metis server, so only one person can be signing in with Claude
OAuth at a time. A second person gets "Someone else is signing in … Try again in about N minutes". You can end your own
attempt with **Cancel sign-in** (closing the dialog does the same) and the port is free again within a second.
Starting a new sign-in replaces your own earlier attempt. Operators can follow each attempt in **Settings →
Application logs** (entries named `OAuth sign-in started`, `completed`, `failed`, `cancelled`, with a cause such
as `timeout` or `port-in-use`; pasted addresses and codes are never logged).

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

## Platform support

The managed Claude Code CLI sign-in (private terminal, per-connection profile,
sandboxed official CLI) is a Linux feature. The Metis server itself installs on
Linux, macOS and Windows; only the managed Claude CLI part is Linux-only.

| Host | Managed Claude CLI sign-in | Notes |
| --- | --- | --- |
| Linux x86_64 or aarch64 (glibc) with systemd | Supported | Prepared native path: `bash metis-install.sh --prepare-claude`. Needs bubblewrap, `python3` and `curl` on the host and unprivileged user namespaces. |
| Linux with systemd inside WSL2 | Supported as Linux | Same requirements as above. |
| Linux without systemd (many containers, WSL1) | Not supported by the prepared path | The installer has no separate systemd precheck and fails at its first `systemctl` call. Use the explicit external portal mode instead. |
| Linux musl (Alpine), armv7 and other architectures | Not supported | The installer only knows the `x86_64` and `aarch64` architectures and the matching glibc `claude-code-linux-<arch>` package. |
| macOS and Windows | Not supported | The sign-in reports "Claude CLI enrollment requires Linux with native isolation enabled." even if portal variables are set. The experimental OAuth connection method is a separate path and is not covered here. |

Everything below was derived from reading the source tree at the time of
writing; file references are to that tree. Not every row was reproduced on a
live host of the given type.

## Readiness diagnostic

Server operators can run a read-only check of everything the Claude Code
integration depends on. It is available to Metis host administrators only,
because the results name host paths and kernel settings:

```
GET /api/providers/claude-readiness
```

The answer is `{ generatedAt, mode, ready, checks }`. `mode` is `prepared`
(native Linux install prepared with `--prepare-claude`) or `explicit` (portal
or externally managed CLI). Every check is `{ id, ok, detail, hint? }`; `hint`
is present only for a failed check and holds the copyable operator command.
Checks that depend on an earlier failed check report "skipped" instead of
guessing. A failed `advisory` check does not make `ready` false.

The probes are fixed and parameterless: no user input reaches a shell, every
external call has a short timeout, nothing is installed or changed, and secrets
are never part of the output. The check only talks to the npm registry when one
is configured.

| Mode | Check ids |
| --- | --- |
| both | `platform`, `arch`, `libc`, `bwrap`, `userns` (real `bwrap --unshare-user` smoke test), `data-dir`, `clock` |
| prepared | `service-name`, `systemd`, `python3`, `curl`, `bridge`, `socket` (present, owner, mode), `health` (control socket answers and the sandboxed CLI starts), `registry` |
| explicit | `isolation`, `account`, `cli-path`, `cli-version` (against v2.1.268), `portal-url`, `portal-socket` |

In a prepared installation `bridge.py`, `runtime.py` and `claude` are symlinks
into a generation directory (`current -> gen-<sha256>`). That is the normal
layout. `bridge` follows the links and passes only if the target is a regular
file and the file and its directories are root-owned and not writable by group
or others. Otherwise it names the reason: missing, broken symlink, wrong owner
or wrong permissions.

### In the Settings UI

Host administrators also see the same checks in Settings -> Providers -> Claude
Code as a collapsible **Diagnostics** panel. Nothing is requested while the
panel is collapsed. Expanding it runs the checks once; "Run checks again"
repeats them. Each row shows passed, advisory or failed, the detail text and,
for a failed row, the copyable operator command from `hint`. Because the check
may contact the configured npm registry, it is never run automatically in the
background.

Other users never see the panel, and the endpoint itself answers 401/403 for
anyone who is not a host administrator. When the connection status cannot be
verified, the status line says so and, for administrators, points to the
"Diagnostics" panel below. The private sign-in dialog shows the named reason of
a failed prepared runtime (for example "Prepared Claude runtime is not selected
on this host.") instead of a generic message; reasons that contain paths,
tokens or transport errors are still hidden from that dialog on purpose.

## Troubleshooting

Most failures are reported as one generic sentence in Settings -> Providers. Use
this table to find the real cause. "What you see" is the behavior of the
release this document ships with.

| Condition | What you see | What to do |
| --- | --- | --- |
| The server runs on macOS or Windows | "Claude CLI enrollment requires Linux with native isolation enabled." (`enrollment-preflight.ts`) | Not supported. Run Metis on a Linux host, or use another connection method for Claude. |
| `bubblewrap` is not installed | Explicit mode: "Claude CLI enrollment requires an executable Bubblewrap installation." Prepared mode: "Prepared Claude runtime refused the health check. Its helper files or socket may be missing or outdated." (`bwrap` and `health` checks) The installer stops with "Install distribution bubblewrap before provisioning". | Install the distribution package that provides `/usr/bin/bwrap`, then re-run the prepare step. |
| `python3` is missing at `/usr/bin/python3` | The runtime bridge cannot start, and the server shows "Prepared Claude runtime check failed because python3 could not be started." (`python3` and `health` checks). | Install the distribution `python3`. The bridge is started as `/usr/bin/python3 -I -B ...`. |
| `curl` is missing at `/usr/bin/curl` | Provisioning fails while it fetches npm metadata or the CLI package (no precheck message). | Install `curl` before provisioning. It is only needed at provisioning and sync time. |
| bubblewrap is present but unprivileged user namespaces are blocked (Ubuntu 24.04 AppArmor `kernel.apparmor_restrict_unprivileged_userns=1`, `user.max_user_namespaces=0`, some LXC/Docker/WSL1 hosts) | At provisioning the installer detects it and either installs a managed AppArmor profile or stops with "bubblewrap cannot create a user namespace: <detail>". If the host changes later, chat turns fail with the SDK's "Claude Code process exited with code 125" and Settings shows "Prepared Claude runtime refused the health check. Its helper files or socket may be missing or outdated." The `userns` check runs the real `bwrap --unshare-user` smoke test and names the failure. | Check `sysctl kernel.apparmor_restrict_unprivileged_userns user.max_user_namespaces`, then `sudo -u <web-user> /usr/bin/bwrap --unshare-user --ro-bind / / /bin/true; echo $?`. Allow user namespaces for bubblewrap or move the service to a host that permits them. Do not disable the sandbox. |
| Update from an older release: the runner or socket does not exist yet (`/run/metis-claude-<service>/control.sock`) | The bridge exits with 125, health is false, and Settings shows "Prepared Claude runtime did not answer in time. Its systemd socket may be stopped or missing." or "Prepared Claude runtime refused the health check. Its helper files or socket may be missing or outdated." (`socket` and `health` checks) | An older updater cannot install the runtime. Run `sudo bash metis-install.sh --prepare-claude` once from a release that contains the flag (add `--service-name NAME` for a custom service name; the flag is not in v1.0.32). Check `ls -l /run/metis-claude-<service>/control.sock` and `systemctl status metis-claude-<service>.socket`. |
| Claude CLI version drift | The installer pins one CLI version and `sync-cli` never installs an older one. The documented minimum for an external CLI is v2.1.268. The readiness diagnostic compares it in explicit mode (`cli-version` check); in prepared mode the runtime health check does not report the version, so only the installer pin applies. A CLI whose `auth status` output cannot be parsed ends in "The Claude Code CLI returned an unreadable login status, so signing in again will not help..." (or "...failed while checking the login...") instead of a sign-in prompt | Run `sudo python3 -I -B scripts/claude-native-install.py --service <service> check` and re-run `sync-cli` from a release that matches your CLI. |
| Unsupported architecture | Provisioning fails with a Python `KeyError` for `platform.machine()` | Only `x86_64` and `aarch64` (glibc) are supported. |
| npm registry unreachable, mirror or proxy in use, offline host | Provisioning fails during the metadata or tarball download. A wrong digest fails closed ("SHA-512"). The error is visible only on the operator console or update log. | Pass `--artifact` with a reviewed tarball, or a trusted HTTPS `--registry` mirror. The chosen registry is remembered in the install record. |
| Profile or data directory is not writable or has a foreign owner | Prepared mode keeps state in `/var/lib/metis-claude-<service>`; the installer refuses a foreign state directory ("Refusing foreign or insecure state directory"). In explicit mode the profile directory `<state>/claude-cli/<connection-id>` is created by the web service; a failure ends as the generic "Could not start the private Claude Code sign-in. Ask your server operator to check enrollment." | Check ownership and mode of the state directory. SELinux is not handled by Metis at all: on an enforcing host check `getenforce` and `ausearch -m avc -ts recent` for denials against the Metis units. |
| Sign-in link expired, or the runtime could not start | The private terminal answers with HTTP 410 plus `X-Metis-Terminal-Reason: ticket` (expired or already used link; the page shows "This sign-in link expired or was already used. Links are valid for 45 seconds..."), or with HTTP 503 plus `X-Metis-Terminal-Reason: runtime` (the prepared Claude runtime could not be started; the page points to Diagnostics and the server error log records "Claude private sign-in could not start the prepared runtime"). A stream that ends without any output reads "The Claude runtime closed immediately without any output..."; a failed request reads "Could not reach the Metis server...". The invitation lifetime is 45 seconds and measured on the server. | For an expired link open a new sign-in and use it right away; browser clock skew cannot expire it. For the runtime reasons open Settings → Providers → Claude Code → Diagnostics and follow the failed check (socket, python3, bridge). |
| Sign-in over plain HTTP on a non-local address | HTTP 403. The page and the sign-in button say "Private sign-in requires HTTPS or localhost..." A pop-up blocker that stops the new tab shows "Your browser blocked the new tab..." with a link that is valid for 30 seconds. | Open Metis through HTTPS or localhost; allow pop-ups for Metis or use the offered link. |
| Reverse proxy buffers or times out the private terminal | The terminal opens but stays blank or ends early. The terminal uses a streaming HTTP POST (not a WebSocket), sends `X-Accel-Buffering: no`, and has a 310-second route limit. | Disable response buffering and make the proxy read timeout longer than 310 seconds for the Claude terminal route. |
| External portal behind a proxy without WebSocket upgrade | The broker answers raw HTTP 403 with no reason (only `/display` upgrades; the origin must equal the configured portal origin). | Forward `Upgrade` and `Connection` headers and keep the portal origin exactly as configured. |
| Browser blocks the pop-up | The sign-in opens a blank tab with `window.open`. If blocked, a fallback link is shown. | Allow pop-ups for the Metis origin or click the link. |
| Host clock far off | The `clock` check fails when the system time is more than one day before this build (`release-manifest.json`, else the package manifest). `time-sync` warns without blocking when `timedatectl` reports NTP is not synchronized. TLS and Anthropic sign-in fail on a badly skewed clock. A Raspberry Pi has no RTC battery and loses the time on every power cycle. | Set the time (NTP): `sudo timedatectl set-ntp true`. See the [Raspberry Pi section of docs/PLATFORM-SUPPORT.md](PLATFORM-SUPPORT.md#raspberry-pi-pi-5-arm64). |
| 32-bit userland on a 64-bit kernel | The `userland` check fails when Node, `uname -m`, `getconf LONG_BIT` and `dpkg --print-architecture` contradict each other. A start fails with "required file not found" because the 64-bit loader is missing. | Use a 64-bit (arm64) Raspberry Pi OS image. See the [Raspberry Pi section of docs/PLATFORM-SUPPORT.md](PLATFORM-SUPPORT.md#raspberry-pi-pi-5-arm64). |
| 16 KiB kernel pages (Raspberry Pi 5 default) | The `pagesize` check only informs. If the CLI then fails with an ELF alignment or "Unsupported system page size" error, the readiness report names the cause and the kernel hint. | Use the 4 KiB kernel: `kernel=kernel8.img` in `/boot/firmware/config.txt`, then reboot. See the [Raspberry Pi section of docs/PLATFORM-SUPPORT.md](PLATFORM-SUPPORT.md#raspberry-pi-pi-5-arm64). |
| CLI crashes or does not start | The `cli-version` and `health` checks classify SIGILL, SIGSEGV, SIGBUS, SIGABRT, "cannot execute binary file", "GLIBC_x not found", EACCES and ENOEXEC into a named cause with a hint. | Follow the hint shown in the report; run the CLI manually as the service account for the full error. |
| `bubblewrap`, `python3` or `curl` missing | The check hint shows the package manager command for the detected distribution (`/etc/os-release`), for example `sudo apt install bubblewrap`. | Run the command, then run the check again. |
| Memory cgroup disabled | The `memory-cgroup` check warns (non-blocking): `MemoryMax` of the runtime unit is not enforced. | Add `cgroup_enable=memory` to the single line of `/boot/firmware/cmdline.txt` and reboot. See the [Raspberry Pi section of docs/PLATFORM-SUPPORT.md](PLATFORM-SUPPORT.md#raspberry-pi-pi-5-arm64). |
| `METIS_CLAUDE_CODE_CLI` is wrong | The path must be absolute, under `/usr/`, root-owned and not group/world writable. Otherwise: "Claude Code CLI is unavailable. Install Anthropic's executable in a trusted system directory." | Fix path and ownership. |
| Any of `METIS_CLAUDE_CLI_SIGN_IN_URL`, `METIS_CLAUDE_CLI_ENROLL_SOCKET`, `METIS_CLAUDE_CODE_CLI` is set on Linux | The prepared path is switched off silently and the explicit portal mode is used instead. | Unset them for the prepared path, or finish the portal setup. |
| `METIS_NATIVE_ISOLATION=1` on a root-run install | "Claude CLI enrollment requires a non-root service account." | Use a non-root service account. Do not enable isolation alone on a legacy root install. |
| Invalid `AI_CHAT_SERVICE_NAME` | The runtime check reports "Prepared Claude runtime check failed because the service name is invalid." (`service-name` check). The name must match `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$`. | Correct the service name. |
