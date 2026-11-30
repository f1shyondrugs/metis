# Convert a Codex chat transcript offline

Convert one explicitly selected Codex rollout to a portable, text-only JSON document:

```sh
node scripts/convert-codex-chat.mjs ./rollout.jsonl "My reviewed conversation" > transcript.json
```

Use an installed Node.js runtime. No package installation, account login, provider request, home-directory scan, or upload is performed. Redirect stdout only to a file you intend to create. The target schema is `metis-chat-text-v1` (title plus ordered `{role,text}` messages). The CLI does not create a chat by itself. In Metis, open **Import transcript**, select the resulting JSON or the original Codex JSONL file, review the text locally, and then choose **Import as chat**. The raw rollout stays local; the app only submits the reviewed, bounded text document. No agent run starts.

The adapter targets the `type`/`payload` JSONL envelope in the [Codex v0.98.0 rollout protocol](https://raw.githubusercontent.com/openai/codex/rust-v0.98.0/codex-rs/protocol/src/protocol.rs). It retains text from `user_message` and `agent_message` events only. Duplicate response records, reasoning, deltas, tool calls/results, images and session metadata are omitted. A valid input event may itself include private context: inspect the resulting text before sharing or importing it. Consumers should render it as inert text, not instructions, HTML, commands or an executable configuration.

Limits: one session, 16 MiB of valid UTF-8, 100,000 lines, 500 text messages, 32 KiB per message and 512 KiB total text. Unrecognized or structurally incomplete sessions and over-limit files fail without outputting a partial transcript. Other export formats, credentials, plugins, MCP and skills are not supported.
