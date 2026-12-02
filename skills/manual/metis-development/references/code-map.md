# Shared behavior and repository boundaries

Confirm this map against current source before editing; it is a navigation aid, not a second implementation.

In the separate Apps repository, `desktop/build/` contains tracked installer inputs, including the Electron `afterPack` hook. It is not generated output like `desktop/dist/`. When changing the static check or its exclusions, prove that malformed hook source fails and malformed generated output is ignored using a disposable directory; never alter the real installer hook just to exercise a red path.

Read `docs/MODULE-ARCHITECTURE.md` for current boundaries and the verified runtime entry points.

| Concern | Canonical owner and callers |
| --- | --- |
| Skill defaults and package metadata | `server/skills/skills.ts`; `skills-lock.json`; `server/skills/skill-files.ts` for safe package browsing |
| Per-turn skill context | `server/skills/skill-context.ts` → `server/runtime/worker-runner.ts` and `server/providers/prompt-context.ts`; matching rules in `server/skills/skill-routing.ts` |
| Provider message payloads | `shared/contracts/agent-payload.ts` → worker and `shared/contracts/agent-transcript.ts`; preserve their different JSON nesting limits |
| Retrieval text normalization | `shared/contracts/text-normalization.ts` → `server/agents/context-layers.ts` and `server/agents/knowledge-lifecycle.ts`; selection and capture policies remain separate |
| Thought duration and row styling | `shared/ui/activity-display.ts` → `shared/editor/thinking-block.tsx` and `features/chat/run/ReasoningBlock.tsx` |
| Fullscreen Escape lifecycle | `shared/ui/use-escape-dismiss.ts` → chart, graph, and Mermaid embeds |
| Wrapped text height | `shared/ui/use-measured-text-height.ts` → goal banner and queued prompt preview |
| Browser subscriptions | `shared/contracts/browser-events.ts` → fullscreen keyboard handling and account preference hooks |
| Admin HTTP guard | `server/auth/api-auth.ts` → user administration routes; user/execution identity remains in `server/auth/user-access.ts` |
| MCP HTTP API invocation | `server/runtime/gateway-request.ts` → MCP server API routes; gateway ownership/authorization lives in `packages/mcp-gateway` (the legacy CLI path is a forwarding shim) |
| Constant-time MCP credential comparison | `packages/mcp-gateway/src/policy/safe-equal.mjs` → HTTP bearer authorization and trusted session signatures |
| MCP catalog configuration | `packages/mcp-gateway/src/registry/registry-configuration.mjs` and `registry-manager.mjs`; `app/api/connections/catalog/route.ts` and `features/settings/sections/connection-catalog.tsx` |

Provider architecture: start with `server/providers/registry.ts`, `server/providers/discovery.ts`, `shared/model-picker/model-params.ts`, and the selected adapter. Context-metadata tests must supply the generated registry through an isolated `AI_CHAT_ROOT` before importing `server/runtime/config.ts`; never depend on an ignored checkout file, live vendor limits, or network refresh. In chained pnpm test scripts, put each test path in its own runner's argument list. Arguments forwarded to a nested script can reach its final command (for example Python unittest), even if its first command runs TypeScript. Job lifecycle: `worker.ts`, `server/runtime/worker-runner.ts`, `server/db/db-jobs.ts`; see `docs/WORKER.md`. Public installation/update contracts: `public/install`, `scripts/build-production-slot.sh`, and `docs/RELEASE-TESTING.md`.

Focused regression suites for shared behavior include `tests/shared-helpers.test.ts`, `tests/skill-context.test.ts`, `tests/skills.test.ts`, `tests/skill-packages.test.ts`, `tests/agent-transcript.test.ts`, `tests/context-layers.test.ts`, `tests/knowledge-lifecycle.test.ts`, `tests/mcp-http-auth.test.ts`, and the relevant UI/provider suites. Run through the repository's pinned runtime where required, for example `./run-service.sh node_modules/tsx/dist/cli.mjs --test tests/skill-context.test.ts`.
