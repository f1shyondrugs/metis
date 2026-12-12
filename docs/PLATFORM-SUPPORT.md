# Platform support

This page states what is supported where, what each install type needs, and what to collect when something fails. It is derived from the installer scripts, `README.md`, `docs/NATIVE-UPDATER.md`, `docs/NATIVE-RUNTIME-ISOLATION.md`, `docs/CLAUDE-CODE-CLI.md` and the code. Anything that has not been confirmed on a real machine is marked **unverified**.

## 1. Supported platforms

| Platform | Architectures | Install type | Service manager | Status |
| --- | --- | --- | --- | --- |
| Linux (glibc, systemd) | x64, arm64 | prebuilt native package | systemd (`<service>.service` + `<service>-worker.service`) | Primary target. Linux x64 packages are built on Ubuntu 22.04, arm64 on Ubuntu 24.04. |
| macOS | arm64, x64 | prebuilt native package | launchd (app under `~/Applications`) | Supported by the installer; end-to-end coverage on real hardware is **unverified** here. |
| Windows | x64 | prebuilt native package | native background host, Start menu / Installed Apps entry "Metis AI" | Supported by the installer; end-to-end coverage on real hardware is **unverified** here. |
| Windows (Docker Desktop, WSL2) | x64 | Docker container, `install/docker.ps1` | Docker Desktop (container restart policy) | **untested**, Docker Desktop required |
| macOS (Docker Desktop) | arm64, x64 | Docker container, `install/docker.sh` | Docker Desktop (container restart policy) | **untested**, Docker Desktop required |
| Other (BSD, musl/Alpine, armv7, 32-bit, non-systemd Linux) | – | none | – | Not supported. The installer stops with "No prebuilt Metis package for <arch>" or "unsupported OS"; no local build is started. |

### Linux distributions (Docker test matrix)

The Linux installer is exercised in disposable Docker containers by `tests/installer-matrix` (runner: `scripts/test-installer-matrix.sh --all`, details in `tests/installer-matrix/README.md`). The containers run **without systemd**, so the matrix proves the installer's detection, early aborts and error messages, not a complete install. "Tested" below means exactly that.

| Distribution | Status | What the matrix covers |
| --- | --- | --- |
| Ubuntu 22.04, Ubuntu 24.04 | tested (Docker, without systemd) | `--dry-run` detection report, `SYSTEMD_MISSING` early abort, offline, low-disk and busy-port cases, missing `python3` and `USER` |
| Debian 12 (Raspberry Pi OS Bookworm base), Debian 11 | tested (Docker, without systemd) | same cases as above |
| Fedora (latest), Arch Linux (latest) | tested (Docker, without systemd); support level best-effort | same cases, package-manager branches `dnf` / `pacman` |
| Rocky Linux 9 | tested (Docker, without systemd, only the variant with `python3`); support level best-effort | the variant without `python3` cannot be built, because `dnf` depends on `python3` |
| Alpine (musl) | **not supported** | the installer stops early with `UNSUPPORTED_LIBC`; the Metis package ships glibc binaries and needs systemd. Nothing is changed. |
| All other Linux distributions | best-effort, not tested | the installer works from `os-release` and the available package manager (`apt-get`, `dnf`, `yum`, `pacman`) |
| Arch Linux package (`metis-server-bin`) | AUR draft in [`packaging/aur`](../packaging/aur/README.md) (unpublished) | not part of the matrix |

`install/linux.sh --dry-run` prints one `Detected:` line (distro, architecture, package manager, systemd state, missing packages) so you can see what the installer found before anything is changed.

**Not tested by the matrix** (do not read "tested" above as covering these):
- A real install, start, update and rollback with a running systemd. The matrix marks `x-real-install` as skipped on every distribution; only the CI job `installer-real-systemd` (GitHub runner) and `scripts/verify-clean-install.sh` (section 6) cover it, and neither was run on the development host.
- arm64: only the CI jobs with `--platform linux/arm64` under QEMU emulation (best-effort, non-blocking); no local run.
- macOS and Windows installers (see section 6, "Only verifiable on real machines").
- Raspberry Pi hardware (memory, cgroup controllers, kernel flags; see section 4).
- Alpine with a bash-less base image: `bash: not found` appears before the installer code runs; this row is skipped in the matrix and `UNSUPPORTED_LIBC` is covered by the `py` variant and `tests/installer-preflight.test.mjs`.

Version requirements:

- **Node.js**: `>=22` (`engines` in `package.json`). Native packages ship their own Node (default 22.16.0, `METIS_NODE_VERSION`); only a source checkout uses the system Node.
- **pnpm**: 9.x (`packageManager` pins 9.15.4; CI uses the same). Needed only for source checkouts and development.
- **Older libc / OS**: an older libc than the build host can fail the native preflight. The updater then stops without touching running services.
- **Docker**: supported as a separate install type with limits, see [DOCKER.md](DOCKER.md). `install/linux.sh --docker` does not install it; it exits and points to `install/docker.sh`. Windows uses `install/docker.ps1`. Tested on x86_64 Linux only; Docker Desktop on Windows and macOS is untested; no image is published yet. The containers in section 6 are a test environment for the native installer and are unrelated.

## 2. Prerequisites per install type

### Linux (systemd), stable
- Run the installer as a file, not through `curl | bash`.
- Bootstrap (`install.sh`) needs `curl`, `sha256sum` or `shasum`, and `/bin/bash`. It resolves the release through the GitHub API, downloads `SHA256SUMS`, and verifies the platform package before extraction. No Git, pnpm, compiler or JS dependency install on the host.
- systemd with permission to create system units (root or sudo).
- `bubblewrap` at `/usr/bin/bwrap`: the installer tries to install it through apt, dnf, yum or pacman when it is missing (`server-requirements.json` lists `bubblewrap` and `claude-code` for Linux).
- Arch Linux: the installer never runs a partial upgrade (`pacman -Sy <package>`). It installs with `pacman -S --needed --noconfirm`; if the package database is stale it stops with `PACKAGE_DB_STALE` and asks you to run `sudo pacman -Syu` first.
- Unprivileged user namespaces must be allowed for provider sandboxing (see section 4). Ubuntu 24.04 restricts them by default via AppArmor.
- `/usr/bin/python3` for Claude staging and the credential/console services.
- Free ports: web 3100, MCP 8787 (configurable via `--port`, `--mcp-port`).
- Useful flags: `--install-dir`, `--data-dir`, `--agent-cwd`, `--port`, `--host`, `--mcp-port`, `--service-name`, `--public-url`, `--version TAG`, `--non-interactive`, `--allow-root-agents` / `--deny-root-agents`, `--dry-run`. Run with `--dry-run` first.
- Last-resort fallback: if no home directory can be determined, `install/linux.sh` falls back to `HOME=/tmp`. Set `HOME` or `--install-dir` explicitly on minimal hosts.

### macOS
- Bootstrap needs `curl`, `shasum`, `/bin/bash`. The installer dispatches to `install/macos.sh`.
- Architecture arm64 or x64; Node 22+ is required where the installer does not bundle it (**exact conditions unverified**; the stable package is documented as self-contained).
- Installs under `~/Applications`; background host via launchd (`deploy/launchd/metis-ai.plist.template`).
- Root agents default on; `--deny-root-agents` available.

### Windows
- PowerShell bootstrap without `param()` (safe for `iex`); it saves `windows.ps1` and runs it with `-File` and `-NonInteractive`.
- Parameters include `-InstallDir`, `-DataDir`, `-AgentCwd`, `-Port` (3100), `-McpPort` (8787), `-ServiceName` (`MetisAI`), `-Version` or `-Commit` (mutually exclusive), `-DryRun`, `-Help`; uninstall with `-Command uninstall -Yes [-KeepData] [-RemoveData]`.
- The installer checks that the ports are free (`Assert-AvailablePorts`) and writes `HKCU` keys (no machine-wide registry changes).
- The Windows Remote Client lives in a separate repository and is not part of this install.

### Source checkout (developers)
- Node 22+, pnpm 9+, Git. `pnpm install`, `pnpm build`, `pnpm start` (`tsx server.mjs`).
- `AI_CHAT_SECRETS_KEY` is required (64 hex characters or 32 bytes base64).
- Data directory via `CHAT_DATA_DIR` (database `CHAT_DB_PATH`); listen address via `PORT` (default 3100) and `AI_CHAT_HOST` (default 127.0.0.1).
- The source/commit install is an explicit developer option of the installers; it is not the stable path.

### Docker
- Docker and the Compose plugin preinstalled, and a user who can reach the daemon.
- Windows and macOS: Docker Desktop, running (Windows: WSL2 backend, virtualization, Linux containers). **Untested.**
- `install/docker.sh --image <ref>` (Windows: `install\docker.ps1 -Image <ref>`); about 8 GB free disk for the first install.
- Details and what does not work in the container: [DOCKER.md](DOCKER.md).

## 3. Providers per platform

| Provider | Linux | macOS | Windows | Notes |
| --- | --- | --- | --- | --- |
| API-key providers (OpenAI, Anthropic, Gemini, xAI/Grok, OpenRouter, OpenAI-compatible, Ollama/local) | works | works (**unverified** on hardware) | works (**unverified** on hardware) | Plain HTTPS/HTTP clients; no OS-specific component. Vertex/ADC additionally needs a GCP project. |
| Claude Code CLI (official CLI subscription login, default) | works; runs inside Bubblewrap | **unverified** | **unverified** | Needs user namespaces and `/usr/bin/bwrap` on Linux. The OAuth (experimental) alternative is separate. See `docs/CLAUDE-CODE-CLI.md`. |
| Codex | works | **unverified** | works in principle (`server/providers/codex/account.ts` handles Windows npm shims); **unverified** | Needs the Codex CLI installed. |
| Cursor | works; isolated through Bubblewrap | not supported | not supported | `server/providers/cursor/runtime.ts` throws "Native isolation requires Linux" on other platforms. |
| Antigravity | works with Python 3 and `pip install google-antigravity` (`requirements-antigravity.txt`: `>=0.1.14`); isolated on Linux | **unverified** | **unverified** | Needs `python3`. |

Native-runtime isolation (Cursor, ACP, Antigravity, the Claude CLI) is Linux-only and fails closed: without unprivileged user namespaces or `/usr/bin/bwrap` the runtime does not start. There is no OS-level boundary on macOS or Windows. Operating as root additionally needs `METIS_PROTECTED_LOGIN_MODE=trusted-root` for protected logins. Do not loosen the sandbox to make a provider "work"; see `docs/NATIVE-RUNTIME-ISOLATION.md`.

## 4. Known limitations

1. **Ubuntu 24.04 / AppArmor**: `kernel.apparmor_restrict_unprivileged_userns=1` blocks unprivileged user namespaces. Bubblewrap-based providers then fail closed with `BUBBLEWRAP_PREFLIGHT_FAILED`. Fix by allowing the namespaces for `/usr/bin/bwrap` according to the distribution documentation, not by disabling Metis's sandbox.
2. **No shell-less hosts**: several update and device paths call `/bin/bash` directly (`scripts/package-update-runner.mjs`, `scripts/claude-native-update.mjs`, `server/updates/installer-update.ts`, `server/devices/remote-actions.ts`, the MCP gateway shell runner). On Windows the corresponding features are not expected to work; **unverified**.
3. **Linux-only helpers** with fixed paths: the ordinary native browser (`/opt/metis-ordinary-browser`), the native-sandbox service, the Claude native runtime. They are intentionally Linux-only.
4. **Office preview** shells out to `unzip`. If `unzip` is missing the preview is silently empty rather than showing an error.
5. **Platform account checks**: `server/auth/user-access.ts` uses `sudo -n -l -U`, which is Linux-only.
6. **OAuth device label**: `server/providers/oauth.ts` reports `WINDOWS` on win32 and `MACOS` on every other platform (including Linux). Effect on providers **unverified**.
7. **Voice transcription** needs `ffmpeg`; a missing binary is reported as an error.
8. **armv7 / 32-bit / Raspberry Pi OS 32-bit**: no prebuilt package. arm64 Raspberry Pi OS is covered by the linux-arm64 package; see "Raspberry Pi (Pi 5, arm64)" below. RAM limits on small boards are **unverified**.
9. **Updates**: A/B slots with rollback. A failed rollback ends in `ROLLBACK_RECOVERY_REQUIRED` and needs manual recovery. `.env` and data live outside the slots.
10. **Release drafts**: releases stay drafts until all platform packages and slot launches are verified, so a platform can lag behind a release.

### Raspberry Pi (Pi 5, arm64)

Status: the linux-arm64 package is the only supported path. Nothing below has been run on a real Raspberry Pi by the Metis team yet; every statement is either derived from the shipped files (checked on the v1.0.37 arm64 package) or marked **unverified**.

**Requirements**

- **64-bit userland.** `dpkg --print-architecture` must print `arm64` and `getconf LONG_BIT` must print `64`. A 32-bit Raspberry Pi OS (armhf) running on a 64-bit kernel still reports `aarch64` from `uname -m`, so the installer's architecture check passes, but the arm64 binaries cannot start there. Reinstall with the 64-bit image. The effect of armhf on the installer and on the Claude runtime is **unverified**; there is no explicit armhf check in the installer today.
- **glibc.** The v1.0.37 arm64 package needs glibc 2.34 or older (highest symbol versions: bundled Node 2.28, `pty.node` 2.34, Claude 2.17), so Raspberry Pi OS based on Debian 12 (bookworm) or Debian 13 (trixie) is sufficient. Claude Code's native binary is glibc-only (no musl).
- **Bundled Node** is 22.23.5 in that package; no system Node is needed.
- **Disk.** The package is about 788 MB (`metis-server-v1.0.37-linux-arm64.tar.gz`). The updater keeps a second slot for rollback and extraction needs space on top, so plan for several GB free. The installer checks free space before it installs any package or downloads the build: it needs `package size * 5 + 512 MiB` (download, unpacked build, rollback copy, reserve) and stops with `Not enough free disk space in <dir>: <need> MiB required (...), <avail> MiB available. ... Nothing was changed.` The updater applies the same formula and reports `DISK_FULL`. A slow SD card can make the download, hash check and extraction slow; the timeouts on slow cards are **unverified**. An NVMe or SSD is recommended.
- **RAM.** 4 GB boards are **unverified**; 8 GB or more is recommended. There is no memory estimate before installation.
- **Packages.** `curl`, `/usr/bin/python3` and `/bin/bash` (all part of the default image, **unverified** on Lite), plus `bubblewrap` (installed automatically by the installer through apt when `/usr/bin/bwrap` is missing). `unzip` (Office preview) and `ffmpeg` (voice) are optional and not installed automatically.
- **User namespaces.** Required by the Claude runtime and other sandboxed providers. They are normally allowed on Raspberry Pi OS; check with the `bwrap` line of the diagnostic snippet below (`bwrap rc=0` is healthy). If it fails, Claude Code cannot start and the UI shows only a generic "Prepared Claude runtime is unavailable." message.

**Known problems and workarounds**

1. **16 KiB page size (Pi 5 default kernel `kernel_2712.img`).** `getconf PAGESIZE` prints `16384`. The ELF files of the Claude arm64 binary 2.1.337 and of the v1.0.37 arm64 package are aligned to 64 KiB, so the ELF loader error "ELF load command address/offset not page-aligned" is not expected with these files. Third-party programs built for 4 KiB pages can still fail on 16 KiB kernels (for example jemalloc builds with "Unsupported system page size", and the browser tool's Chromium GPU process, which has been reported to crash on 16 KiB Pi 5 kernels). The browser-tool behaviour on a real Pi is **unverified**. Workaround, about 5 % slower in general: add `kernel=kernel8.img` to `/boot/firmware/config.txt` and reboot, then check that `getconf PAGESIZE` prints `4096`. If it does not, run `sudo apt install --reinstall linux-image-rpi-v8` and reboot. Back up `config.txt` first.
2. **Memory cgroup is off by default.** The default kernel command line of Raspberry Pi OS contains `cgroup_disable=memory`. The Claude runtime unit sets `MemoryMax=2G`; without the controller systemd cannot enforce it. Whether the unit still starts is **unverified**. Check with `cat /sys/fs/cgroup/cgroup.controllers` (the word `memory` must be present). To enable it, append `cgroup_enable=memory` to the single existing line of `/boot/firmware/cmdline.txt` (do not add a line break) and reboot. On kernels older than 6.12 also add `cgroup_memory=1`.
3. **Wrong clock without a battery.** The Pi 5 has an RTC but no battery by default, so the time is wrong after a power cycle until NTP has synchronised. TLS errors such as "certificate is not yet valid" and token-expiry errors can follow. Check `timedatectl` (`System clock synchronized: yes`). Waiting for synchronisation, or fitting an RTC battery on the J5 connector, avoids this. The Claude login invitation is limited to 45 seconds but is timed independently of the wall clock, so clock skew does not shorten it.
4. **Opaque Claude failures.** When the prepared Claude runtime cannot start, Metis today reports a generic unavailable message (the bridge exits with code 125). Use the diagnostic snippet and the journal commands in section 5 to find the cause; do not loosen the sandbox.
5. **`numa=fake=8` on the Pi 5 kernel.** Some tools that look at per-node memory report too little RAM (reported for Claude Code upstream). Impact on Metis is **unverified**.

**Read-only diagnostic snippet** (no `sudo`, no secrets, changes nothing; run it on the Pi as the user that installed Metis and attach the output to a support request):

```bash
uname -m; uname -r; dpkg --print-architecture; getconf LONG_BIT; getconf PAGESIZE
head -n 4 /etc/os-release; date; timedatectl 2>/dev/null | grep -i synchronized
df -h / | tail -n 1; free -m | head -n 2
cat /sys/fs/cgroup/cgroup.controllers
command -v bwrap python3 curl
bwrap --unshare-user --ro-bind / / true; echo "bwrap rc=$?"
systemctl list-units 'metis*' --no-pager | head -n 20
systemctl status 'metis-claude-*.socket' --no-pager 2>&1 | head -n 15
```

Healthy 64-bit Pi 5: `aarch64`, `arm64`, `64`, page size `4096` or `16384`, `synchronized: yes`, `memory` in the controllers line, `bwrap rc=0`. `bwrap` or `python3` missing from `command -v` output means the prerequisites above are not met.

## 5. Diagnostic information for support

Collect and attach (never include secrets, `.env` content, tokens or the secrets key):

```bash
uname -a; uname -m
cat /etc/os-release                 # Linux
sw_vers                             # macOS
systeminfo | findstr /B /C:"OS"     # Windows
node --version; pnpm --version      # source installs
ldd --version | head -1             # glibc version (Linux)
free -h; df -h <install-dir> <data-dir>
command -v bwrap python3 curl tar unzip ffmpeg git systemctl
sysctl kernel.unprivileged_userns_clone kernel.apparmor_restrict_unprivileged_userns   # Linux, may not exist
systemctl status <service>.service <service>-worker.service
journalctl -u <service>.service -u <service>-worker.service --since "1 hour ago" --no-pager
curl -fsS http://127.0.0.1:<port>/api/system/version
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<port>/api/status   # 503 is expected while the worker is not running
```

Also include: the installer command line with all flags, the installer's last 50 lines of output, the Metis version/commit, the install type (stable package or source), the provider and login method in use, and the updater error code (`INTEGRITY_CHECK_FAILED`, `HEALTH_CHECK_FAILED`, `DISK_FULL`, `ASSET_UNAVAILABLE`, `EACCES`/`EPERM`/`ENOSPC`/`ENOENT`, `BUBBLEWRAP_PREFLIGHT_FAILED`, `ROLLBACK_RECOVERY_REQUIRED`, `UPDATE_FAILED`) when an update failed. Logs of the Metis Logs page for the affected job or chat help for runtime issues.

## 6. Clean-room verification

Goal: prove "fresh machine → installer → start → health → update → rollback" on an environment that has nothing from a previous install.

### What the CI covers
`.github/workflows/ci.yml` runs on every push to `master` (and manually):
- **verify** (ubuntu-22.04, ubuntu-24.04): typecheck, architecture test, wiring check, stable test subset, release contract, `bash -n` of the installers, build, and a final non-blocking stage "full" that runs every test group via `scripts/run-tests.mjs`.
- **platform-smoke** (macos-latest, windows-latest, non-blocking): installer `--help`/`--dry-run`, path and quoting tests, build, and `scripts/smoke-server-start.mjs` (start the server against an empty temporary data directory on a free port and poll `/api/system/version`).

Two further jobs cover the Linux installer: `installer-matrix` (Docker containers per distribution, including best-effort arm64 and Alpine) and `installer-real-systemd` (real systemd on a runner). They are described in `tests/installer-matrix/README.md`; their results are not reproduced here. Apart from those jobs, CI does **not** run the real installer, systemd, launchd, the Windows service layer, A/B updates or provider logins. These need a real machine or VM.

### Procedure (any disposable Linux target with systemd)
1. Provision a fresh target: a VM, an `systemd-nspawn` rootfs, or a container that runs systemd as PID 1. Use a distribution you want to certify (for example Ubuntu 22.04, Ubuntu 24.04, Debian 12, Fedora, Arch).
2. Run `scripts/verify-clean-install.sh` (see `--help`). It performs, with a log per step:
   1. preflight (tools, installer syntax)
   2. install with the installer, non-interactive, non-default service name and port
   3. start and wait for the services
   4. health through `/api/system/version`
   5. write a sentinel into the data directory
   6. update (`--update-cmd`)
   7. health after update
   8. rollback (`--rollback-cmd`)
   9. health after rollback
   10. verify the sentinel is intact
3. Update and rollback are skipped, and reported as skipped, unless you pass the commands: the exact trigger depends on the release under test and is not assumed by the script.
4. Always use a separate service name and port; never run against a production host.

Examples:

```bash
# See what would run, and which runner is available (no changes)
bash scripts/verify-clean-install.sh --dry-run

# Docker container with systemd (image must already exist locally; the script never pulls)
bash scripts/verify-clean-install.sh --runner docker --image <local-systemd-image> --allow-privileged

# Disposable VM over SSH
bash scripts/verify-clean-install.sh --runner ssh --ssh-target <user@vm>
```

Exit codes: `0` all steps passed, `1` a step failed, `2` usage error, `3` no runnable target on this host.

### Host findings (read-only check on the development host, 2026-12-10)
- Present: `docker` (daemon reachable), `ssh`, `curl`, `bash`, `bwrap`, `python3`, `git`, `tar`. The `lxc` snap is installed but unusable (snap AppArmor error).
- Absent: `podman`, `systemd-nspawn`, `machinectl`, `debootstrap`, `qemu-system-x86_64`, `multipass`, `shellcheck`, `pwsh`.
- No local image with a systemd base distribution exists, and pulling images was out of scope. A real fresh-distro run was therefore **not executed** on this host. The script's `--dry-run` and the procedure above are the delivered result.
- A container is also not a faithful substitute for a VM for Bubblewrap/user-namespace behaviour; certify provider sandboxing on a VM.

### Only verifiable on real machines
- macOS (arm64 and x64): launchd host, `~/Applications` install, update and rollback, Claude/Codex CLI paths.
- Windows 11 x64: PowerShell bootstrap, per-user registry entries, service host, uninstall scope, port checks, Codex shims.
- Ubuntu 24.04 with default AppArmor restrictions, and a full install on Debian, Fedora and Arch for the package-manager branch that installs `bubblewrap` (the Docker matrix reaches only the early steps because it has no systemd).
- linux-arm64 (including a Raspberry Pi) for the arm64 package and memory behaviour.
