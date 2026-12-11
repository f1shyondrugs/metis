<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./public/banner-dark.svg">
  <img src="./public/banner-light.svg" alt="Metis" width="100%">
</picture>

### A private, extensible workspace for AI agents. Self-hosted, with any model, built on MCP.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Release](https://img.shields.io/github/v/release/f1shyondrugs/metis?label=release)](https://github.com/f1shyondrugs/metis/releases/latest)
[![Stars](https://img.shields.io/github/stars/f1shyondrugs/metis?style=flat)](https://github.com/f1shyondrugs/metis/stargazers)

[Install](#-quick-start) · [Website](https://metis.f1shy312.com) · [Discord](https://discord.gg/zMyy4xhJDf) · [Docs](https://metis.f1shy312.com/docs/) · [Issues](https://github.com/f1shyondrugs/metis/issues) · [Contributing](./CONTRIBUTING.md)

</div>

> [!TIP]
> **New to Metis?** Visit the [website](https://metis.f1shy312.com) for an overview and read the [documentation](https://metis.f1shy312.com/docs/) to get started.

---

<p align="center">
  <img src="./public/screenshot.png" alt="Metis: private AI agent workspace" width="100%">
</p>

## Metis Overview

Metis treats a conversation as a durable workspace instead of a chat transcript. The agent, its context, its tools and the files it creates live together in one private application that you run yourself, without tying everything to a single model provider.

**Key capabilities:**

- **Full agent runtime** - streaming, tool calls, thinking blocks, follow-up questions, cancel and resume, durable chat history
- **MCP gateway** - discover, register and call local or remote MCP servers from one endpoint
- **Browser control** - persistent, authenticated browser sessions with tabs, forms, clicks, typing and screenshots
- **Any provider** - OpenAI, Anthropic, Google, xAI, OpenRouter, Ollama, Codex, Claude Code and any OpenAI-compatible endpoint
- **Remote devices** - enrolled clients run commands, tests and file operations on your own machines
- **Workspaces** - plans, canvases, notes, memories, terminals and files next to the conversation

## 🚀 Quick Start

**Prerequisites:**
- macOS, Linux or Windows
- An API key or login for any [supported provider](#-providers) (optional if you only want to look around)

### Installation

```bash
# macOS / Linux
/bin/bash -c "$(curl -fsSL https://github.com/f1shyondrugs/metis/releases/latest/download/metis-install.sh)"
```

```powershell
# Windows (PowerShell)
irm https://github.com/f1shyondrugs/metis/releases/latest/download/metis-install.ps1 | iex
```

Then open [http://127.0.0.1:3100](http://127.0.0.1:3100) and create the first account in the first-run UI. Read the setup token from `DATA_DIR/setup-token`.

> [!NOTE]
> The installer downloads one SHA-256-verified package for your platform. It does not clone Git or build anything on your machine. Port, directory, service name and other options are in the [installation guide](./docs/INSTALL.md).

### Updating

Use **Settings → Updates** in the app. A new release is staged separately, verified at startup, and rolled back automatically if it fails.

---

## ✨ Features

| Area | What you get |
| --- | --- |
| **Agent runtime** | Streaming responses, tool calls, thinking blocks, follow-ups, run cancellation, resume support |
| **Context and files** | Uploads, previews, references, pinned context, model-aware context limits |
| **Workspaces** | Plans, canvases, notes, memories, remote files and terminals |
| **Browser control** | Tabs, navigation, forms, clicks, typing, scrolling, screenshots, viewport control |
| **Voice input** | Speech transcription for composing messages |
| **MCP gateway** | Registry discovery, workflows, automations, web and documentation tools |
| **Remote execution** | Authenticated command execution, testing and file operations on enrolled devices |
| **Sharing** | Share chats and attachments by link, optional password, clone and revoke |
| **Administration** | Provider discovery and testing, preferences, status checks, recovery flows |

## 🔌 Providers

Connections are managed in **Settings → Providers**. Keys and account credentials are encrypted at rest and never returned to the browser.

- **Hosted:** OpenAI, Anthropic, Google Gemini, xAI/Grok, OpenRouter, Cursor
- **Local:** Ollama, LM Studio, vLLM, LiteLLM
- **Agent CLIs:** Codex, Claude Code, Antigravity
- **Generic:** any OpenAI-compatible API (Groq, DeepSeek, Mistral, Together and others)

Set `AI_CHAT_SECRETS_KEY` before saving a connection. See [Configuration](./docs/CONFIGURATION.md) for details.

## 🧩 MCP Gateway

The gateway lives in [`packages/mcp-gateway`](./packages/mcp-gateway/README.md). It connects the agent runtime to local and remote MCP servers and offers discovery, workflows, web and documentation tools, and platform integrations. Set a long random `MCP_BEARER_TOKEN` and keep it on localhost or behind an authenticated proxy.

## 🖥️ Remote Client

The desktop Remote Client lets Metis run commands and apps on your own PCs. It is maintained in [metis-remote-client](https://github.com/f1shyondrugs/metis-remote-client) and updates itself from GitHub Releases.

## 🛠️ Development

```bash
git clone https://github.com/f1shyondrugs/metis.git
cd metis
pnpm install
cp .env.example .env     # set a login username and password
pnpm dev                 # http://127.0.0.1:3100
```

Requires Node.js 22+ and pnpm 9+. More commands (tests, typecheck, lint, production build) and the project layout are in [CONTRIBUTING.md](./CONTRIBUTING.md) and the [documentation](https://metis.f1shy312.com/docs/).

## Documentation

Full documentation is on **[metis.f1shy312.com/docs](https://metis.f1shy312.com/docs/)**. Reference guides that live in this repository: [installation](./docs/INSTALL.md), [configuration](./docs/CONFIGURATION.md), [updater](./docs/NATIVE-UPDATER.md) and [deployment](./docs/DEPLOY.md).

## Contributing

Contributions of code, docs and bug reports are welcome. Start with the [Contributing Guide](./CONTRIBUTING.md) or open an [issue](https://github.com/f1shyondrugs/metis/issues).

## Support the Project

**Like Metis?** Give it a ⭐ on GitHub.

## Security

> [!WARNING]
> **Metis can execute powerful operations** through agents and MCP servers. Do not expose a default installation to the public internet. Use strong secrets, a trusted TLS proxy, least-privilege MCP settings and isolated working directories. See [`SECURITY.md`](./SECURITY.md) for deployment guidance and how to report vulnerabilities.

## Disclaimer

Metis is provided **"as is"**, without warranty of any kind, express or implied. You install and use it entirely **at your own risk**.

The author and contributors take **no responsibility or liability** for:

- any damage, data loss, downtime or security incident resulting from installing, configuring or running Metis, including commands, file changes and actions performed by AI agents, MCP servers or remote clients,
- how other people use, modify, host or distribute Metis or any fork of it,
- content generated by connected AI models and the costs charged by third-party providers,
- the availability or behavior of third-party services and MCP servers you connect.

You are responsible for your own deployment, backups, credentials and compliance with applicable laws and provider terms. See the [MIT License](./LICENSE) for the full warranty disclaimer and limitation of liability.

<p align="center">
  <a href="https://blog.codinghorror.com/the-works-on-my-machine-certification-program/">
    <img src="./public/works-on-my-machine.png" alt="Official Works On My Machine Certification Badge" width="280">
  </a>
</p>

## License

Metis is released under the [MIT License](./LICENSE). Its free too
