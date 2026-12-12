# Native updater V2

## Supported strategy

New stable server installs and stable server updates use the same prebuilt OS/architecture packages. The installer resolves the release, verifies its platform archive's SHA-256 before extraction, and creates the first slot and a stable launcher. Node and production dependencies come from the package; the installer does not need Git, pnpm or a compiler. The separate browser runtime is provisioned during initial setup. A missing package or invalid checksum fails instead of falling back to a build.

Run later updates through **Settings → Updates**. Existing V2 installs (including a V2 bootstrap still running from its original checkout) already support stable packages; do not rerun the first-time installer over them. Explicit commit installs remain a separate source/development path.

The desktop keeps electron-updater 6. No Velopack/MSIX migration is performed.

Windows server updates use an on-demand Task Scheduler action so stopping the old host's process tree cannot kill its updater. The task uses the current SID and already-effective elevation only; normal interactive accounts are never upgraded to Administrator. Built-in service identities retain their own identity. A custom non-interactive service account must use an operator-managed update task rather than borrowing credentials or silently changing logon rights. On Linux, managing existing system services still requires the OS authority configured by the installer; this change does not create a privileged helper or grant sudo rights.

## Migrate a native Linux V1 installation

From a separate host terminal, run the normal stable installer from v1.0.31 or later. No migration flag is required. The v1.0.30 installer does not include this migration. Use the same OS user as the registered service; if that user is not root, authorize its existing `systemctl stop/start` permissions with `sudo -v` in the same terminal first. The migration does not grant service permissions.

```bash
bash metis-install.sh
```

The installer uses the registered service's working directory. For a custom service name used with the standard installer, pass `--service-name NAME`. If you provide `--install-dir`, it must match that service's installation. An existing V2 install still uses **Settings → Updates**; a fresh machine still gets a fresh installation.

This path recognizes the standard Linux systemd install layouts from v1.0.25–v1.0.28. It refuses Docker, custom service launchers/drop-ins, and unsupported layouts instead of guessing. It does not update the Windows desktop app or apply to macOS/Windows server installs. For those older installations, use the matching v1.0.29 V2 bootstrap or a separate native installation and planned data migration. The old V1 **Update** button runs its own local installer; use the current stable installer once to take this path.

The migration verifies the package and all three existing services before stopping them. Allow a short maintenance window for the stop/start and finish active work first. Do not run this inside Metis itself, or start another installer or manual update concurrently. It keeps the existing systemd units, environment, service names, ports, data paths and V1 checkout intact. It takes a private SQLite backup at `DATA_DIR/metis-before-v1-migration.sqlite` and stores a copy of the original service launcher. It atomically selects a new package slot, checks the served version and assets, and restores the original launcher and verifies V1 again if the new start fails. If interrupted, rerun the same migration with the same release; it verifies recovery before another switch. An error that requires recovery is not success; keep the backup and consult the affected service logs. The database is never overwritten automatically.

After success, use **Settings → Updates** for subsequent stable releases; no local build or reinstallation is needed.

## Bubblewrap on native Linux servers

The Linux server installer installs the distribution's `bubblewrap` package if
`/usr/bin/bwrap` is missing. This applies to stable installations, supported
V1 migrations, and explicit source installations. Settings package updates
using the new runner check the same dependency before taking services offline.
An unattended updater without package-install privileges stops and asks a host
administrator to install it. An update launched by an older runner cannot
retroactively run this preflight; provision the package once if needed.
macOS, Windows, and Remote Client installers are unchanged.

Installing the binary does not turn on native isolation, change OS account
mappings or namespace policies, or provision Claude's private sign-in service.
For the prepared native runtime, see [Linux Claude provisioning and first-hop repair](./CLAUDE-NATIVE-INSTALL.md). Explicit managed enrollment remains documented in [Claude Code CLI](./CLAUDE-CODE-CLI.md).

## Server transaction

1. Resolve the exact published tag and platform asset through GitHub. Require HTTPS and a matching GitHub SHA256 digest or exact checksum sidecar. Retry transient interrupted downloads, never bad checksums.
2. Stage under `INSTALL_DIR/.metis-releases`. Bound archive bytes/entry count and reject traversal, escaping symlinks, duplicate entries and special files. Verify manifest, build ID, Node major and native node-pty loading before stopping any service.
3. Stop only this installation's named app/worker/MCP services. Save a consistent SQLite backup at `DATA_DIR/metis-pre-update.sqlite` (one replaced snapshot, not an unbounded archive).
4. Atomically replace `.metis-release.json`, start the named services and verify app/worker/gateway health, actual served release identity and browser assets.
5. On failure restore the old code pointer, restart and verify the previous package's release identity (or service health for a legacy source rollback). A durable transaction journal recovers interrupted activation on the next attempt. An unprovably stale lock is never stolen. Keep the active and previous release; referenced/recent versions are deferred by the shared retention helper.

Before staging, the next update also removes slot and staging directories an earlier run left in `.metis-releases` (for example after a failed rollback). It keeps the active and previous release, the target of an unfinished transaction, anything younger than one hour or used by a live process, symlinks and unknown names, and deletes nothing when the release pointer or process state cannot be read. Each removal is recorded as `orphan-removed` with the directory and reason; anything deferred as `cleanup-deferred`.

The package's Next configuration is emitted as JavaScript in CI before pruning development tools. It does not ship a TypeScript Next configuration that could trigger a compiler installation on the host; the packaged startup smoke test also checks that package/lock files remain unchanged.

The old source installation remains untouched as the first rollback target. Application data and `.env` stay outside package releases. Code rollback does not blindly restore user data: the SQLite snapshot is preserved for explicit recovery if a migration makes old code incompatible. Rollback failure is reported as recovery-required, never success.

Native package CI builds linux-x64, linux-arm64, darwin-arm64, darwin-x64 and win32-x64 with their own native dependencies and Node 22. Releases remain drafts until every platform package and its initial-slot launch verifies. The same publish job uploads installer scripts, archives and checksums before publishing. Linux x64 uses Ubuntu 22.04; ARM uses Ubuntu 24.04. Older libc/OS versions can fail native preflight without touching services. Windows CI uses a hoisted dependency layout to avoid requiring Developer Mode for package symlinks.

## Diagnostics

Host administrators can download a bounded, allowlisted phase/error report from `GET /api/admin/system/update/logs?download=diagnostics`. Authentication and Host-Admin checks remain mandatory. The report excludes raw installer output, configuration, credentials, URLs and account data.

Desktop tray actions provide Check for updates, Install downloaded update and Export update diagnostics. Update checks/downloads coalesce, transient downloads retry at most twice, and integrity/permission/disk errors stop immediately. Installation occurs only after the shared Quit coordinator drains the owned background processes; hidden windows do not count as Quit. The downloaded installer remains managed by electron-updater.

## Update channels

- Stable (default): prebuilt release packages with SHA256 verification. No git clone, no local build.
- `commits`: managed source install that follows `origin/master`. The installer fetches the selected commit and runs `git -C <install_dir> reset --hard <ref>` (`install/linux.sh`). **Local edits and local commits in the managed checkout are lost.** Ignored install state (`.env`, data directory) is kept. Keep your own changes in a separate clone. Covered by `tests/installer-dirty-checkout.test.ts`.

## Preflights

The updater and the installer check these before changing anything. A failed check leaves the running version untouched.

| Check | Requirement |
| --- | --- |
| Architecture | A package must exist for the platform and CPU (`metis-server-<tag>-<platform>-<arch>.tar.gz`). A 32-bit userland on a 64-bit kernel gets an explicit error. |
| Download space | Free space for `package size * 5 + 512 MiB`. |
| Activation space | At least 256 MiB free at the install root. |
| Backup space | Database + WAL size + 256 MiB free in the data directory for the pre-update backup. |
| Runtime | The package's bundled Node is v22 and loads `node:sqlite`, `node-pty` and `tsx`. |
| Init system | systemd must be running (Linux). |

Non-blocking warnings (printed, recorded as diagnostics phase `host-warning`, the update continues):

| Code | Meaning and remedy |
| --- | --- |
| `MEMORY_CGROUP_DISABLED` | The kernel memory cgroup controller is disabled, so systemd cannot enforce memory limits (`MemoryMax`). Metis still works. Raspberry Pi OS: remove `cgroup_disable=memory` from `/boot/firmware/cmdline.txt` and reboot. Probe file: `/sys/fs/cgroup/cgroup.controllers` (override: `METIS_CGROUP_CONTROLLERS_FILE`). |
| `CLOCK_UNSYNCHRONIZED` | `timedatectl show -p NTPSynchronized --value` reports `no`. Without a correct time, HTTPS downloads and update checks can fail (a Raspberry Pi has no battery-backed clock). Check network access to a time server with `timedatectl status`. |

## Installer preflights

`install/linux.sh` runs these checks in this order, each before it changes anything:

1. systemd must run as init (`/run/systemd/system` is a directory). Otherwise it stops with `SYSTEMD_MISSING` (container, WSL). With `--dry-run` it prints the same text as a warning and continues.
2. The release lookup. If `api.github.com` is unreachable, it stops with `UPDATE_OFFLINE`.
3. Free disk space (`package size * 5 + 512 MiB`).
4. bubblewrap, then `/usr/bin/python3`, installed through the system package manager. If python3 cannot be installed it stops with `PYTHON3_MISSING` and prints the distro command to run.

`$USER` may be unset (containers, `sudo -i`); the installer falls back to `id -un`.

The updater (`package-update-core`) checks systemd before the download. On a SHA-256 mismatch it names the first 12 hex characters of the expected and actual hash and states that the running version was not changed.

When the new release fails its health check, the updater rolls back and puts a short, secret-free cause (for example `/api/status returned HTTP 503`) into the error message and the run events (`detail`), together with the sentence that the previous version was restored. If several services fail, up to three causes are listed by service name (`app: …; worker: …; mcp: …`); the stored diagnostic detail is capped at 200 characters.

## Error codes

| Code | Meaning | Remedy |
| --- | --- | --- |
| `SYSTEMD_MISSING` | systemd is not running (container, WSL, other init system). Nothing was changed. | Run on a systemd host, or replace the build and restart the services yourself. |
| `UPDATE_OFFLINE` | GitHub is unreachable. | Check internet, DNS and proxy, then retry. |
| `UPDATE_RATE_LIMITED` | GitHub rate limit reached. | Wait for the stated time, then retry. |
| `UPDATE_NOT_FOUND` | HTTP 404: the release was removed or is not published yet. | Check the version; retry once the release is published. |
| `UPDATE_LOOKUP_FAILED` | Another HTTP error from the release lookup, or an unexpected transport error while reading release metadata or the checksum. The message names the cause without URL query strings. | Retry in a few minutes. The running version is unchanged. |
| `CLAUDE_PROVISION_REQUIRED` | The Claude helper must be prepared by a root operator. | Run `sudo bash metis-install.sh --prepare-claude` on the server, then repeat the update (see `docs/CLAUDE-NATIVE-INSTALL.md`). |
| `UPDATE_DOWNLOAD_INCOMPLETE` | The download was truncated or stalled (connect timeout 30 s, idle timeout 60 s, 3 attempts), or it failed with an unexpected error, including one thrown inside the HTTP library (the message names the cause). The partial file is discarded. | Retry. The running version is unchanged. |

## Verification boundaries

Run package transaction/security tests, existing native installer tests, the desktop controller/quit tests and genuine isolated Electron smoke tests. Then run TypeScript and a bounded production build. The five-OS CI matrix and real Windows/macOS installation upgrades must pass before calling a release cross-platform verified. Local Linux fixtures are not proof of native Windows/macOS installer success.
