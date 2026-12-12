# Installation

Full installer reference for Metis. For the short version see the [README](../README.md#-quick-start).

## One-line installer

Metis installs natively on Linux, macOS, and Windows. Linux uses systemd;
macOS and Windows use native background hosts. The bootstrap downloads the
platform installer to a temporary file and executes it, preserving interactive input.

```bash
/bin/bash -c "$(curl -fsSL https://github.com/f1shyondrugs/metis/releases/latest/download/metis-install.sh)"
```

The installer downloads one SHA-256-verified package for your OS and
architecture, including the built application, production dependencies and Node.
It does not clone Git, install JavaScript dependencies or build Metis on the host.
First setup may provision the separate browser runtime.

For an existing installation, use **Settings → Updates**. A new release is
staged separately; Metis verifies startup before accepting it and restores
the previous release if it fails. For installations predating package updates,
see [the migration notes](docs/NATIVE-UPDATER.md).

Uninstall with the same bootstrap:

```bash
/bin/bash -c "$(curl -fsSL https://github.com/f1shyondrugs/metis/releases/latest/download/metis-install.sh)" -- uninstall --yes --keep-data
```

The same command works on macOS and Linux. Do not use `curl | bash` against
`linux.sh` or `macos.sh` directly.

The default path never creates an account or asks for credentials. Start the app and create the first account in the first-run UI. For agents and CI, pass optional configuration flags after `--`:

```bash
/bin/bash -c "$(curl -fsSL https://github.com/f1shyondrugs/metis/releases/latest/download/metis-install.sh)" -- \
 --non-interactive --port 3100
```

Use `--help` for the available options.

On Windows, the one-liner is a bootstrap without a `param()` block so
`Invoke-Expression` is valid. It saves `windows.ps1` and invokes it with
`-File`:

```powershell
irm https://github.com/f1shyondrugs/metis/releases/latest/download/metis-install.ps1 | iex
```

For a prompt-free Windows installation, download the platform script and pass
named arguments:

```powershell
irm https://raw.githubusercontent.com/f1shyondrugs/metis/master/install/windows.ps1 -OutFile install.ps1
.\install.ps1 -NonInteractive
```

During a normal interactive installation, every installer asks for the
installation directory before it creates files or installs dependencies. Press
Enter to accept `~/metis-ai`, or enter a different path.

Root agents are enabled by default in Linux/macOS installations, with no extra
flag or root prompt. The first-run UI offers the root OS user after the operator
setup token is entered. Use `--deny-root-agents` to disable root execution;
`--allow-root-agents` re-enables it on an existing installation. Upgrades preserve
an existing explicit setting. Root agent workspaces must be inside the root
user's home, and root execution remains limited to Host-Admins.

All three installers also accept argument-only configuration for the install
directory, data directory, agent workspace, ports, bind address, service name
and public URL. Use `--help` on Linux/macOS or `-Help`
on Windows for the complete list.

Windows registers **Metis AI** in the Start menu and Installed Apps. A windowless
host starts at sign-in, supervises the web app, worker and MCP gateway, and writes
logs to the data directory. The Start menu entry opens the interface in your
default browser. macOS installs a Finder/Spotlight app under `~/Applications`;
launchd runs the native services in the background. Create your account in the
browser; installer password arguments remain optional for automation.

The installers check the effective web/MCP ports before staging the package.
A conflict reports the port and owning process; use `-Port` / `-McpPort` on
Windows or `--port` / `--mcp-port` on macOS to choose free ports. Existing
configuration is preserved on upgrade, so change its `.env` ports when needed.
An unrelated HTTP 200 response is not accepted as Metis health.

### Non-interactive options

The option names are intentionally listed side by side so the same deployment
configuration can be reproduced on every supported operating system. Linux and
macOS use Bash options; Windows uses PowerShell named parameters.

| Purpose | Linux | macOS | Windows | Default |
| --- | --- | --- | --- | --- |
| Installation directory | `--install-dir DIR` | `--install-dir DIR` | `-InstallDir DIR` | `~/metis-ai` |
| Runtime data directory | `--data-dir DIR` | `--data-dir DIR` | `-DataDir DIR` | `INSTALL_DIR/data` |
| Agent workspace | `--agent-cwd DIR` | `--agent-cwd DIR` | `-AgentCwd DIR` | user home |
| Web port | `--port PORT` | `--port PORT` | `-Port PORT` | `3100` |
| Bind address | `--host HOST` | `--host HOST` | `-Host HOST` | `127.0.0.1` |
| MCP gateway port | `--mcp-port PORT` | `--mcp-port PORT` | `-McpPort PORT` | `8787` |
| Service/task name | `--service-name NAME` | `--service-name NAME` | `-ServiceName NAME` | `metis-ai` / `MetisAI` |
| Public URL | `--public-url URL` | `--public-url URL` | `-PublicUrl URL` | `http://127.0.0.1:PORT` |
| No prompts | `--non-interactive` | `--non-interactive` | `-NonInteractive` | off |
| Native runtime | default | `--native` | `-Native` | every platform |
| Allow root agents (Host-Admins only) | `--allow-root-agents` | `--allow-root-agents` | — | on |
| Disable root agents (also on upgrade) | `--deny-root-agents` | `--deny-root-agents` | — | preserve current setting |
| Dry run | `--dry-run` | `--dry-run` | `-DryRun` | off |
| Skip tool installation (source mode only) | — | — | `-SkipRuntimeInstall` | off |
| Show help | `--help` or `-h` | `--help` or `-h` | `-Help` | — |

For Linux and macOS, pass installer arguments after `--` to
`/bin/bash -c "$(curl ...)"`. For PowerShell, download `install/windows.ps1`
and invoke it with `-File`. `-SkipRuntimeInstall` affects only the explicit Windows source installer.

The installer uses safe defaults for machine-specific values and does not create
the first user; read the operator token from `DATA_DIR/setup-token` locally and
enter it in the first-run UI. The Linux installer always prints the exact `sudo cat` command under the
open URL; on an interactive terminal it also shows the one-time token on that terminal only (never in
logs; suppressed by `--no-token-print`, `--non-interactive`, `CI` or redirected output). The app creates this private file before listening. Review downloaded scripts before
executing them in security-sensitive environments. Use `--commit` (Windows:
`-Commit`) for a separate, developer-only source installation.

The installers also ask whether the web application should be reachable on the
local network. The secure default binds to `127.0.0.1`; choosing the network
option binds to `0.0.0.0` and requires a firewall or trusted TLS reverse proxy.

The scripts are hosted in the repository under `install/`; the website and
Nginx configuration are not required for installation. Every installer writes
an installation manifest and a matching uninstaller into
the selected installation directory. Use `--keep-data` (or `-KeepData` on
Windows) to remove services and application files while retaining chats,
memories, uploads and encrypted provider credentials. Use `--dry-run` before
removal when reviewing an existing installation.


## Development setup


- Node.js 22+
- pnpm 9+
- A supported AI provider credential, unless you only want to explore the UI

### 1. Install

```bash
git clone https://github.com/f1shyondrugs/metis.git
cd metis
pnpm install
```

### 2. Configure

```bash
cp .env.example .env
```

Edit `.env` and set at least a login username/password. For provider
credentials, configure connections later from **Settings → Providers**.
Never commit `.env`.

### 3. Run the development server

```bash
pnpm dev
```

Open [http://127.0.0.1:3100](http://127.0.0.1:3100) and sign in with the
credentials from `.env`.

<details>
<summary><strong>Production-style start</strong></summary>

```bash
pnpm build
pnpm start
```

The custom server listens on `AI_CHAT_HOST` (default `127.0.0.1`) and defaults
to port `3100`. Set `AI_CHAT_HOST=0.0.0.0` only when the app should be
reachable on the local network, and put it behind an authenticated TLS reverse
proxy before exposing it beyond a trusted LAN.
</details>
