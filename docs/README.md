# Metis AI documentation

Canonical docs live here. Root keeps only GitHub/agent entry points: `README.md`, `LICENSE`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`.

**Last review:** 11 Sep 2026. Open production issues are in [PRODUCTION-AUDIT.md](./PRODUCTION-AUDIT.md). Do not stop live `metis-ai` / worker / MCP units as a side effect of tests.

## Start here

| Doc | What it is |
| --- | --- |
| [PRODUCTION-AUDIT.md](./PRODUCTION-AUDIT.md) | Current P0/P1/P2 and leftover August findings (11 Sep 2026) |
| [BUG_PRIORITY.md](./BUG_PRIORITY.md) | Priority list with **fixed vs open** status |
| [SECURITY.md](../SECURITY.md) | Public-deployment checklist and vulnerability reporting |
| [REMOTE-CLIENT-SECURITY.md](./REMOTE-CLIENT-SECURITY.md) | Remote-client permission model |
| [DEPLOY.md](./DEPLOY.md) | Deploy notes (secrets stay out of git) |
| [CLIENT-LOGIN-CONTRACT.md](./CLIENT-LOGIN-CONTRACT.md) | Version discovery, native login, legacy servers, and proxy diagnostics |
| [WORKER.md](./WORKER.md) | Durable worker, concurrency, recovery |
| [CPU-PARALLELISM.md](./CPU-PARALLELISM.md) | Per-core monitoring, current execution model and measured scaling recommendations |
| [ICLOUD-CALENDAR-MANAGEMENT.md](./ICLOUD-CALENDAR-MANAGEMENT.md) | iCloud calendar colors, creation and atomic event moves preserving complete iCalendar resources |
| [MCP-CREDENTIALS.md](./MCP-CREDENTIALS.md) | Protected MCP environment input, encrypted connection settings and session-preserving rollout |
| [PROTECTED-LOGINS.md](./PROTECTED-LOGINS.md) | Protected credential forms, encrypted browser/console reuse and deployment requirements |
| [NATIVE-RUNTIME-ISOLATION.md](./NATIVE-RUNTIME-ISOLATION.md) | Native provider isolation and protected file boundaries |
| [RUNTIME-PERMISSIONS.md](./RUNTIME-PERMISSIONS.md) | Confirmed permission changes, live gateway policy and Codex approval delegation |
| [CONTEXT-EFFICIENCY.md](./CONTEXT-EFFICIENCY.md) | Native Codex instruction replacement and bounded project-memory retrieval |
| [LONG-CHAT-PERFORMANCE.md](./LONG-CHAT-PERFORMANCE.md) | Long-history pagination, data preservation and performance measurements |
| [NOTE-PIN-PERFORMANCE.md](./NOTE-PIN-PERFORMANCE.md) | Note pinning with many chats: measured bottlenecks and changed-only writes |
| [NOTEBOOK-PRESENCE.md](./NOTEBOOK-PRESENCE.md) | Account avatars, notebook-wide presence and permission-scoped follow mode |
| [RELEASE-TESTING.md](./RELEASE-TESTING.md) | Release and upgrade checks |
| [NATIVE-UPDATER.md](./NATIVE-UPDATER.md) | Prebuilt native updates, recovery and desktop diagnostics |
| [PROVIDER-ACCEPTANCE.md](./PROVIDER-ACCEPTANCE.md) | Provider/auth/model test matrix, bounded live probes and evidence reports |
| [STORAGE-RETENTION.md](./STORAGE-RETENTION.md) | Update retention, compiler caches, and safe cleanup boundaries |

## Architecture (historical + current)

| Doc | Status |
| --- | --- |
| [METIS_ARCHITECTURE_AUDIT.md](./METIS_ARCHITECTURE_AUDIT.md) | Snapshot 21 Aug 2026 — do not treat as live open-bug list |
| [METIS_MODERNIZATION_PLAN.md](./METIS_MODERNIZATION_PLAN.md) | Snapshot 21 Aug 2026 — sequencing still useful |
| [FINAL_STABILITY_REPORT.md](./FINAL_STABILITY_REPORT.md) | Snapshot 20 Aug 2026 — what that wave actually shipped |
| [PORT-PLAN-t3-architecture.md](./PORT-PLAN-t3-architecture.md) | t3 architecture port plan |
| [PORT-SPEC-t3-full.md](./PORT-SPEC-t3-full.md) | t3 port spec |
| [BUILD-SPEC-runtime-modes.md](./BUILD-SPEC-runtime-modes.md) | Runtime-mode build spec |

## Design

| Doc | Status |
| --- | --- |
| [DOCUMENT-CONVERSION.md](./DOCUMENT-CONVERSION.md) | Canvas, Plan and Note conversions and shared editor spellcheck |
| [ONBOARDING.md](./ONBOARDING.md) | Per-user/client onboarding, native connection setup, platform downloads and guided product tour |
| [DESKTOP-OVERLAY.md](./DESKTOP-OVERLAY.md) | Agent-managed annotations and isolated rich content boxes on native desktop monitors |
| [PASSKEYS.md](./PASSKEYS.md) | Account passkey enrollment, login, recovery and WebAuthn boundaries |
| [DESKTOP-ASSISTANT.md](./DESKTOP-ASSISTANT.md) | Assistant autosizing, resizable conversation and server-persisted draft/queue |
| [FIELD-DICTATION.md](./FIELD-DICTATION.md) | Shared voice input for Ask-User prose fields and opaque HTML previews |
| [APPEARANCE-THEMES.md](./APPEARANCE-THEMES.md) | Current theme presets, custom JSON format, import/export and design variables |
| [design.md](./design.md) | **Superseded.** Glass/glow is not the live UI target. |

## Chat organization tools

Agents can use `list_chat_titles` to page through visible chats by their actual
sidebar title without loading transcripts. Pass `projectId: null` for unassigned
chats or an ID from `list_projects` to restrict the list. Use `nextCursor`
with the same filter. An agent in a shared chat can only list that project's titles.

Use `move_chat_to_project` with a `chatId` from the title list and a `projectId`
from the project list. Omit `chatId` to move the calling chat, or use
`projectId: null` to unassign it. Only move other chats when asked: the source
run must be in a non-shared chat and the target must belong to the account, be
unarchived, and have no active or paused run. Incognito, automation and team-agent
chats cannot be filed this way. For a shared destination, set `allowShared: true`
only after the user identifies that destination for the chat: moving shares the
transcript with project members. Moving keeps the original title and transcript.

## Package docs (stay next to code)

- [`packages/mcp-gateway/README.md`](../packages/mcp-gateway/README.md) — gateway module boundary. Default listen port in `.env.example` is `8787`; a live host may bind a different `MCP_PORT`.
- [`deploy/nginx/README.md`](../deploy/nginx/README.md) — nginx template notes.
