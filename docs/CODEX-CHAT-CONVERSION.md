# Convert a Codex chat transcript offline

Convert one explicitly selected Codex rollout to a portable, text-only JSON document:

```sh
node scripts/convert-codex-chat.mjs ./rollout.jsonl "My reviewed conversation" > transcript.json
```

Use an installed Node.js runtime. No package installation, account login, provider request, home-directory scan, or upload is performed. Redirect stdout only to a file you intend to create. The target schema is `metis-chat-text-v1` (title plus ordered `{role,text}` messages). The CLI does not create a chat by itself. In Metis, open **Settings → Chats → Import transcript**, select the resulting JSON or the original Codex JSONL file, review the text locally, and then choose **Import as chat**. The raw rollout stays local; the app only submits the reviewed, bounded text document. No agent run starts.

The adapter targets the `type`/`payload` JSONL envelope in the [Codex v0.98.0 rollout protocol](https://raw.githubusercontent.com/openai/codex/rust-v0.98.0/codex-rs/protocol/src/protocol.rs). It retains text from `user_message` and `agent_message` events only. Duplicate response records, reasoning, deltas, tool calls/results, images and session metadata are omitted. A valid input event may itself include private context: inspect the resulting text before sharing or importing it. Consumers should render it as inert text, not instructions, HTML, commands or an executable configuration.

Limits: one session, 16 MiB of valid UTF-8, 100,000 lines, 500 text messages, 32 KiB per message and 512 KiB total text. Unrecognized or structurally incomplete sessions and over-limit files fail without outputting a partial transcript. Credentials, plugins, MCP and skills are not supported.

## Claude Code sessions exported by the Agent SDK

Metis also accepts a JSON serialization of the documented [Claude Agent SDK `getSessionMessages()` result](https://code.claude.com/docs/en/agent-sdk/typescript#getsessionmessages). With the SDK already available in your own project, export **one selected session** as follows. Pass the known project directory explicitly rather than searching all projects.

```ts
const messages = await getSessionMessages(sessionId, { dir: projectDir });
console.log(JSON.stringify(messages));
```

Save the JSON array to a `.json` file, select it under **Import transcript**, and review the extracted text. Only main-thread user and assistant text is accepted; system and explicitly marked subagent records, tool data, images, model metadata and identifiers are excluded. Metis checks that all records belong to one session, rejects duplicate message IDs, and never uploads the original file. Limits: 4 MiB source, up to 10,000 records and the same 500 messages / 32 KiB each / 512 KiB total text limits. This does not import raw Claude Code rollout files or Claude.ai data archives.

## Completed Cursor Agent CLI streams

Save the stdout of an existing Cursor CLI run in the documented [stream-json format](https://cursor.com/docs/cli/reference/output-format) to a `.jsonl` file. The supported combination is `--print --output-format stream-json` **without** `--stream-partial-output`. Select the file in **Import transcript** and review before confirming. Metis accepts one complete, successful run and preserves only ordered user/assistant text. Tool events and the duplicate terminal aggregate are never imported. Limits: 4 MiB, 10,000 events, 500 messages, 32 KiB per message and 512 KiB total text. This does not import a Cursor IDE database, settings, deltas, or the final-result-only JSON format.
