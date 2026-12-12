# AUR draft: `metis-server-bin`

**Status: draft, not published.** Nothing here has been pushed to the AUR. Publishing needs an AUR account held by the maintainers.

The package repacks the prebuilt, checksummed Linux server release (`metis-server-<tag>-linux-<x64|arm64>.tar.gz`) for Arch Linux. It builds nothing from source. It covers the server only; the desktop app is not packaged here.

## Files

| File | Purpose |
|------|---------|
| `metis-server-bin/PKGBUILD` | Package recipe for `x86_64` and `aarch64` |
| `metis-server-bin/.SRCINFO` | Generated metadata, must match the PKGBUILD |
| `metis-server-bin/metis-server-bin.install` | Secret generation and pacman messages |
| `metis-server-bin/metis-ai{,-worker,-mcp}.service` | systemd units |
| `metis-server-bin/metis-server.{sysusers,tmpfiles}` | `metis` system user and directories |
| `metis-server-bin/metis.env` | Example configuration without secrets |
| `metis-server-bin/metis-server-seed-skills.mjs` | Seeds the bundled skills before the app starts |
| `stamp-release.sh` | Writes a release tag and checksums into the PKGBUILD |

## Maintainer steps

The committed PKGBUILD holds placeholders (`https://forge.example.invalid`, `OWNER/REPO`, `v0.0.0`) and does not build until it is stamped.

1. Stamp a release:

   ```bash
   packaging/aur/stamp-release.sh --tag vX.Y.Z --forge https://<release-host> --repo <owner>/<repo>
   ```

   `--forge` and `--repo` can also come from `METIS_AUR_FORGE` and `METIS_AUR_REPO`. `--from-dir DIR` reads local `.sha256` files instead of downloading them. `--arch x86_64` stamps one architecture only. `--skip-srcinfo` is for hosts without `makepkg`.

2. Build and check on Arch as a non-root user (needs `base-devel` and `namcap`):

   ```bash
   cd packaging/aur/metis-server-bin
   makepkg -f
   namcap PKGBUILD *.pkg.tar.zst
   ```

3. Regenerate `.SRCINFO` if the PKGBUILD changed after stamping:

   ```bash
   makepkg --printsrcinfo > .SRCINFO
   ```

4. Copy the contents of `metis-server-bin/` into the AUR Git repository, commit and push.

## Installed layout

| Path | Content | Owner, mode |
|------|---------|-------------|
| `/opt/metis-server` | Release payload, including the bundled Node.js | `root`, not writable by others |
| `/etc/metis/metis.env` | Configuration and secrets (`backup=`) | `root`, `0600` |
| `/var/lib/metis` | Database, workspace, skills, provider runtimes, setup token | `metis`, `0750` |
| `/var/cache/metis/next` | Next.js cache | `metis`, `0750` |

`/opt/metis-server` is read-only for the service. `data` and `.next/cache` inside it are symlinks to the two writable directories. `/opt` was chosen because the payload is a self-contained vendor tree with its own `node_modules` and runtime.

## First start

```bash
sudoedit /etc/metis/metis.env
sudo systemctl enable --now metis-ai metis-ai-worker metis-ai-mcp
sudo cat /var/lib/metis/setup-token
```

The web app listens on `127.0.0.1:3100`, the MCP gateway on `8787`. Installation generates `AI_CHAT_SECRETS_KEY` and `MCP_BEARER_TOKEN` when they are empty, without printing them. Back up `/etc/metis/metis.env`: without `AI_CHAT_SECRETS_KEY`, stored credentials cannot be decrypted. If a database or a `metis.env.pacsave` already exists, no new key is generated.

`pacman -R` keeps `/var/lib/metis` and saves a modified configuration as `metis.env.pacsave`.

## Updates

pacman owns the program files. The units set `METIS_UPDATE_MANAGED_BY=pacman`, which blocks the in-app updater and update schedules. Update with the package and then restart the three units.

The block exists only in releases that contain `shared/contracts/package-managed.ts`. **Stamp a release that includes it.** Older releases ignore the variable.

## Dependencies

`bash`, `bubblewrap`, `coreutils`, `gcc-libs`, `glibc`, `python`, `systemd`. Optional: `git` for work on repositories, `npm` for installing and updating provider CLI and SDK runtimes (they are installed below `/var/lib/metis`) and catalog skills. Without `npm`, providers whose runtime is not bundled cannot be set up.

`namcap` findings that remain on the built package:

- Errors: ELF files under `/opt`, and dangling links. The `data` and `.next/cache` links resolve after installation. Five `node_modules/.bin` links are already dangling in the release archive.
- Warnings: unused or unresolved libraries and Python modules inside the bundled `node_modules`, unstripped or unhardened prebuilt binaries, empty directories, non-FHS manual pages, and `metis.env` not being world-readable (intentional).

## Tested

In a throwaway `archlinux:base-devel` container on `x86_64`, with release archive v1.0.37:

- `makepkg` builds the package. The build log shows one `libfakeroot internal error: payload not recognized!` line with exit code 0; its cause is unknown. File ownership was `root:root`, with no world-writable or setuid files.
- `pacman -U`, secret generation, the `metis` user, links, skill seeding, reinstall, removal and `systemd-analyze verify` of the units.
- `pacman -Qkk` reports no altered program files.

## Not tested and known gaps

- **Service start under systemd.** No Metis process was started on Arch. The unit hardening is unverified at runtime.
- **`aarch64`.** Neither built nor installed.
- **In-app update block with a real release.** v1.0.37 predates it; only the code tests cover it.
- **Claude Code CLI login.** The server expects the helper that `install/linux.sh --prepare-claude` installs (`/usr/local/lib/metis-claude-native/<service>/bridge.py` and `/run/metis-claude-<service>/control.sock`). The package does not provide it, so this login is expected to be unavailable.
- **Browser runtime.** Automatic provisioning of system libraries uses `apt`-style `install --with-deps` and is unverified on Arch.
- **AUR publication.** Not done.

## Open decisions

- Package name (`metis-server-bin`) and install path (`/opt/metis-server`).
- Whether `npm` should be a hard dependency.
- Whether the package should ship the Claude Code login helper.
- Whether a desktop app package (AppImage) follows.
