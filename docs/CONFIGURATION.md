# Configuration

## Provider connections

Provider connections are managed from **Settings → Providers**. Supported
connection types include:

- Cursor
- OpenAI, Anthropic, Google Gemini and xAI/Grok
- OpenRouter
- Ollama and other local endpoints
- Codex, Claude Code and supported Antigravity credentials
- Generic OpenAI-compatible APIs such as Groq, DeepSeek, Mistral, Together,
  vLLM, LM Studio and LiteLLM

API keys and supported account credential bundles are encrypted at rest and are
not returned to the browser. Set `AI_CHAT_SECRETS_KEY` before saving a
connection:

```bash
openssl rand -hex 32
```

The key must represent exactly 32 bytes: 64 hexadecimal characters or a
32-byte base64 value. Google Vertex/ADC connections additionally need a GCP
project and configured Application Default Credentials. The optional
Antigravity Python path needs:

```bash
python3 -m pip install google-antigravity
```



The complete example is in [`.env.example`](./.env.example). The most useful
settings are:

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | Web application port | `3100` |
| `CHAT_USERNAME` / `CHAT_PASSWORD` | Application login | `admin` / required |
| `CHAT_DATA_DIR` | SQLite database and runtime data directory | `./data` |
| `AGENT_CWD` | Default working directory for agent tools | User home |
| `AI_CHAT_SECRETS_KEY` | Encryption key for provider credentials | Unset |
| `MCP_PORT` | MCP gateway port | `8787` |
| `MCP_BEARER_TOKEN` | Gateway authentication token | Unset |
| `MCP_ALLOW_REMOTE_ADMIN` | Allow remote administrative operations | `false` |
| `MCP_ENABLE_REMOTE_SERVERS` | Enable remote MCP servers | `false` |
| `MCP_ENABLE_OPTIONAL_SERVERS` | Enable optional integrations | `false` |
| `MCP_LOCAL_SCRAPER_URL` | Local Scrapling fetch endpoint | `http://127.0.0.1:8890/fetch` |
| `MCP_LOCAL_SEARCH_URL` | Optional SearXNG JSON endpoint tried before Scrapling search | `http://127.0.0.1:8888/search` |
| `MCP_LOCAL_SCRAPER_SEARCH_URL` | Scrapling search fallback used when SearXNG is unavailable | `http://127.0.0.1:8890/search` |
| `VOICE_TRANSCRIPTION_PRIVATE_BASE_URLS` | Host-admin allowlist for exact private/local voice-provider URL prefixes | Unset |

Production installs should run the static-only Scrapling service from
`deploy/systemd/metis-scraper.service.template`. SearXNG is optional: search
uses SearXNG first, then the local Scrapling public-search parser, then the
configured Exa child server. Page fetches use Scrapling first and Exa only for
failed or incomplete public-page extraction. Interactive, authenticated, or
challenge pages belong in the persistent browser instead.

