# Metis AI MCP Gateway

This package is the public module boundary for the Metis AI agent platform's
MCP gateway. Import `index.mjs` for the public dispatcher and registry
operations; run `cli.mjs` to start the HTTP gateway. The implementation is
split across `src/dispatch`, `src/policy`, `src/registry`, `src/transport`
and domain-specific `src/tools`. The legacy installed-service path is a
launcher shim; it has no separate policy or dispatch implementation.

## Layout

- `src/tools/*.mjs` and its subfolders (`browser`, `calendar`, `command`, `conversation`, `devices`, `files`, `notebooks`, `research`) hold the tool handlers; `src/tools/handlers.mjs` merges them into `TOOL_HANDLERS`.
- `src/dispatch/gateway-core.mjs` runs every call through the authorization order: tool policy, `ask_user` credential check, research gate, host policy, explicit root output, runtime approval, local file path check, then the special tool branches (desktop overlay, remote clients, computer use, remote terminal, `client:` targets), and finally the `TOOL_HANDLERS` lookup, calendar, issues, research and the unknown-tool error. Change this order only together with `tests/gateway-dispatch-order.test.mjs`.
- `lib/mcp-core/gateway-core.mjs` is a compatibility shim for installed service units; it holds no logic of its own.

## Configuration

The gateway uses environment variables instead of machine-specific paths:

```text
MCP_PORT=8787
MCP_PUBLIC_URL=http://127.0.0.1:8787
MCP_BEARER_TOKEN=replace-me
MCP_ALLOW_REMOTE_ADMIN=false
MCP_SDK_ROOT=/path/to/node_modules/@modelcontextprotocol/sdk
AI_CHAT_ROOT=/path/to/metis-ai
AI_CHAT_MCP_STATE_DIR=/path/to/state
AGENT_CWD=/path/to/agent-workspace
```

Never commit bearer tokens, chat passwords, `.env` files, databases, or
runtime state. Keep the gateway bound to localhost unless it is protected by
authentication and a trusted network boundary.

## File edits

`edit_file` accepts the existing `path, oldText, newText` form or several ordered
replacements for one file:

```json
{
  "path": "src/config.ts",
  "edits": [
    { "oldText": "enabled: false", "newText": "enabled: true" },
    { "oldText": "timeout: 30", "newText": "timeout: 60" }
  ],
  "dryRun": true
}
```

Later replacements see the preceding replacements. The tool validates every
match before atomically saving the file; a failed edit leaves the file unchanged.
`dryRun` validates and reports replacement counts and first matching lines
without writing. For repeated snippets, explicitly set `replaceAll: true` on
that replacement and optionally `expectedOccurrences` to assert the count.
Legacy single edits support those same flags at the top level.

UTF-8/BOM, existing line endings, ownership and mode are preserved. Files are
limited to 32 MiB, batches to 100 edits. Hard-linked files cannot be atomically
replaced. Server edits execute as the mapped OS identity and remain inside the
permitted workspace. For a Remote Device, use `target: "client:<id>"`.
Updated clients use the native batch operation. Older clients may use a bounded
command transport only under full-access policy; otherwise update the client.
There is one file per call, so existing edit snapshots and message Revert remain
available.

## Organizing chats

`list_chat_titles` returns the authorized chat-index projection (ID, title,
project ID and ownership), not messages. Omit the project filter for the All
sidebar view, use a project ID for its own view, or use null for No Project.
Use the same filter with the returned cursor. Sub-chats, archived chats,
automation runs and Incognito chats are not listed.

Listing requires a direct interactive run. A project with members limits the
listing to that project; a publicly shared chat cannot list titles. Public views
and clones omit turns containing the private title-list tool and its same-turn
assistant text. Never copy private chat metadata into public artifacts.

`move_chat_to_project` still moves the current chat when `chatId` is omitted.
Moving another chat requires a direct private run, an explicitly requested,
owned, inactive regular chat, and a private destination or No Project. To move
another chat into a shared project, use that chat's project picker. No tool
argument can substitute for consent to disclose another transcript.

## Reusable Sub-chats

`delegate_subagent` starts a delegated run with a persistent `chatId`.
`subchat_search` finds previously delegated chats in the current parent chat;
with a specific `chatId`, use `nextBefore` to page through older text. The search
does not return private tool payloads or include Incognito chats. A targeted search also
returns the current model contract. On creation or follow-up, pass `modelId` and/or
`modelOptions` (the same JSON object as the model composer, replacing the full
selection; omit to keep options on the same model, or use `{}` to reset).
`subchat_configure` applies these settings to a directly delegated idle chat without
sending a message. Provider availability, model-chain and project locks still apply.
`subchat_send` starts another run inside the same history. Retry with the same
`requestId` and prompt; an unrelated or active chat cannot be redirected or
interrupted. Use the returned **new** `agentId`/ `jobId` for the usual status, wait
and cancellation tools. Provider-native task runs without a Metis chat ID are
not reusable through these tools.

Managed Sub-chats open the standard Metis chat and keep their own settings,
composer and history. The sidebar derives their nesting from durable delegation
records. Sending uses the normal chat and queue APIs; the recipient receives the
actual user turn. The parent receives bounded activity metadata on its next
prompt or Sub-chat search, not a synthetic user turn or an automatic new run.
Existing archives remain archived.

## Waiting for lifecycle events

Use `wait_for({ event, targetId, timeoutMs? })` in an interactive leased Metis chat.
The timeout defaults to 10,000 ms and accepts integer values from 1 to 30,000 ms.
The tool observes existing work; it does not start or stop it.

| Event | Target | When it matches |
| --- | --- | --- |
| `subagent.terminal` | The `jobId` returned by `delegate_subagent` with `wait: false` | A direct durable child of the calling job reaches `completed`, `error`, `cancelled`, or `interrupted`. Already-terminal children match immediately. |
| `browser.download.completed` | An exact ordinary Metis browser tab ID (`tabId`) | The existing browser event stream emits a successful `browser_download` action after saving, for the same owner, chat, and tab. Only events observed while subscribed on the same application process match; they are not persisted or replayed. |

The response includes `event`, `targetId`, and `outcome` (`matched`,
`timed_out`, or `cancelled`); a matching child also returns its terminal
`status`, not its transcript. Unrelated or missing child IDs are not found.
A missing/closed browser tab or an already-emitted, failed, or externally
initiated download does not match. Each event requires its existing source tool authority: `subagent_status`
or `browser_download`. The response does not expose browser URLs or paths.

Cancel via the MCP request, or stop the calling run. The observer also stops
when the calling job is no longer running or its lease is lost. If the
transport is cancelled, the client may receive a cancellation error instead
of a response. Cancelling the observation does not cancel the target.

There are no subscriptions to arbitrary commands, process IDs, file paths,
remote-device jobs, upload state, protected browser downloads, Cursor-native
task IDs, other runs' children, or external event feeds. Server commands in
this release do not expose a scoped background command lifecycle handle.
The timer `wait` and DOM-condition `browser_wait_for` are unchanged.

The gateway can discover and call registered child MCP servers, expose web and
documentation tools, run allowlisted platform operations, persist workflows,
and provision supported servers from the official MCP Registry. Dangerous
operations such as shell, Docker, filesystem, and service control should only
be enabled in a trusted, authenticated deployment.
