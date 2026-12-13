# Provider context efficiency

Codex receives the stable Metis instruction layer through a private, per-invocation
`model_instructions_file`. The native CLI places it in its native instruction
layer instead of appending it as another user message. Each invocation supplies
the current file, including resumed turns, so mode, rule, skill and memory-policy
changes take effect. The file is deleted after success, cancellation or failure.
With native isolation it lives inside the already mounted account home.

Do not substitute `developer_instructions`: the tested CLI restores the original
developer instructions on resume and ignores changes to that setting. The real
CLI regression test uses a local Responses fixture; no provider account or paid
model requests are involved.

`buildProviderPromptParts` separates instructions from current task context.
Explicit project instructions stay in the instruction layer after global custom
rules, preserving their precedence, and are omitted from the task-context copy.
Other adapters retain the combined `buildProviderPrompt` interface. Explicit
references and attachments are resolved and bounded once by that builder; native
current-turn/recovery text does not add another copy.

Project facts are selected with the existing local relevance scorer, capped at
eight whole facts and 12,000 characters. A lexical mismatch uses at most two recent
facts to support vague follow-ups. All project memories remain in durable storage,
and `list_memories` with project scope can retrieve additional facts. Project
instructions, pinned notes, files, permissions and the existing global/chat-memory
policies remain separate. Both Cursor and alternative provider prompts use this
selection. Saved Always-on choices, skill content, model parameters and runtime
limits are unchanged.

The change prevents new repeated policy snapshots. It does not rewrite old native
rollouts: historical copies remain until the provider compacts them naturally.
It also does not reduce the selected context window or change reasoning effort.

## Memory writes on new and existing installations

Agents look for an existing fact with `list_memories({ scope, query })` before
writing. The query returns at most three previews from that scope; an exact ID
retrieves the complete entry so a targeted edit can preserve other details.

The agent memory endpoint checks the same authorized scope before inserting.
An exact repeat returns the existing ID without changing its content, tags or
timestamps. Strong word overlap returns candidates and does not write anything.
The agent can edit the matching ID, skip the write or, after review, retry with
the candidate IDs in `distinct_from` if the new fact is genuinely separate.
Lexical matches are not semantic proof and never auto-merge or delete records.
The check and insert share one SQLite transaction. No setup, migration, external
service or project rule is required. Existing memories and manual management are
left alone; project, chat and account visibility rules still apply.

## Context compaction contract

`shared/model-picker/compaction-policy.ts` is the only source of compaction
rules. Every provider declares two fields, and the policy does the rest:

| Field | Values | Meaning |
| --- | --- | --- |
| `contextOwner` | `metis`, `native` | Who holds and compacts the history. |
| `contextUsage` | `last-request`, `input-tokens`, `none` | Where the size of the last request comes from. |

Adapters declare them in `capabilities` (`server/providers/adapters`). Cursor has
no adapter and uses `CURSOR_CONTEXT_CONTRACT`.

- Effective window: user override, then provider telemetry, then catalog
  estimate (marked as estimate), otherwise unknown. For native providers the
  window reported by their runtime is the one actually applied.
- Used tokens describe one request, never a sum over tool-loop steps or turns.
  A value above the window is a telemetry error: it is logged, ignored for
  compaction and shown as unknown.
- Automatic compaction starts at 80% of the window and targets 60%. An unknown
  window disables it; `/compact` still works.
- When a compaction cannot get below the threshold, the chat says so instead of
  repeating it. A running turn is never interrupted for compaction.
- Each decision is logged with provider, model, used, window, source, threshold,
  reason, trigger, chat and job ID. Message content and secrets are not logged.

A new provider kind needs an entry in `server/providers/run-kind.ts` and these
two fields. `tests/context-compaction-conformance.test.ts` fails otherwise.

## Verification

Run with the installation's configured Node runtime (Node 22 or newer):

```sh
./run-service.sh node_modules/tsx/dist/cli.mjs --test tests/context-efficiency.test.ts tests/codex-instruction-context.test.ts tests/chat-continuity-context.test.ts tests/skill-context.test.ts tests/recovery-transcript.test.ts
```

The native test checks new and resumed requests, replacement of changed policy,
retention of preceding conversation turns, and deletion of previous instruction
files before resume. Synthetic memory tests check bounded selection without
mutating the stored facts, fresh task context, mode changes and Incognito.

On 11 November 2026 a read-only measurement for the requested Metis context task
selected eight of 50 stored project memories: 6,566 characters instead of 52,167
(87% less in that memory block). This measures prompt characters for one task,
not overall token savings, account credits or a provider invoice.

Reference: [Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference.md).
