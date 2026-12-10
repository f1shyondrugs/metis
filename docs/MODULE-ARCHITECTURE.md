# Metis module architecture

```text
app/                         Next.js route, layout and API entry points
features/
  app-shell/                 Cross-feature navigation and UI composition
  chat/
    approvals/               Approval ownership and decisions
    composer/                Draft input, references and attachments
    queue/                   Queued prompts and client queue contract
    run/                     Client transport, events and run status
    session/                 Chat loading, caching and navigation
    transcript/              Message presentation and projection
  workspace/                 Documents, browser, files, terminals and desktops
  notebooks/                 Notebook navigation, sharing and issue views
  calendar/ automations/ projects/ devices/ account/
  settings/                  Navigation plus individually owned settings sections
shared/                      UI, editor, attachments, model picker, contracts and generated sources
  domain/<area>/             Pure logic and types used by both features and server
                             (account, chat, agents, devices, projects, settings, workspace, notebooks)
server/                      Persistence, auth, provider execution and other server-only domain code
packages/mcp-gateway/        Stable ESM module and executable entry points
  src/dispatch/              Central authorization and dispatch
  src/policy/                Capability, permission and approval rules
  src/registry/              Child and registry configuration
  src/transport/             MCP transports and HTTP lifecycle
  src/tools/                 Tool schemas and domain implementations
services/                    Independently launched service processes
tests/                       Integration tests and cross-feature regressions
```

- Keep route paths and runtime contracts stable. Put request authentication/translation at the entry point; persistence and provider code live in `server/`, not in client modules.
- Prefer the feature that actually owns the operation. Extract shared presentation or protocol types when consumers need the same contract; persistence, permissions, fetch timing and error handling stay with the owner. Shared modules do not import feature or server modules in any form (runtime, `import type` or `import("…")`); a type that shared code needs is defined in `shared/` and re-exported by its former owner. `tests/module-architecture.test.ts` enforces this with a shrink-only allowlist for modules still waiting to move into shared. `shared/contracts/tool-call-display.ts` is a barrel over `shared/contracts/tool-display/*`.
- `server/` never imports `features/` (runtime, type-only or `import("...")` types). Logic that both sides need is pure and lives in `shared/domain/<area>/`; it imports nothing from `features/` or `server/` at runtime. `tests/module-architecture.test.ts` enforces this. Keep `server/` import cycles out by extracting small leaf modules (for example `server/db/global-settings.ts`) or importing from the defining module instead of a re-exporting barrel.
- Compose features in the shell through explicit callbacks or small state contracts. Do not copy behavior or introduce a global store, an omnibus hook or a temporary duplicate implementation to work around an import boundary.
- Keep global styles in cascade order. Add local CSS to the owning feature and import it from `app/globals.css` when it participates in the shared Tailwind build.
- The gateway's public module is `packages/mcp-gateway/index.mjs`; the executable is `packages/mcp-gateway/cli.mjs`. Its old `lib/mcp-core/gateway-core.mjs` path is an installed-service compatibility shim, not a second implementation. All handlers still pass through the gateway's central authorization checks.

AppShell composes feature-owned state, named operations, and views:

| Responsibility | Owning modules |
| --- | --- |
| Chat switches, snapshots and live sync | `chat/session/use-chat-switch`, `use-chat-snapshot-lifecycle`, `use-chat-session-effects` |
| Submit, stream, retry and recovery | `chat/run/chat-submit`, `chat-run-streaming`, `chat-message-revision`, `run-question-actions` |
| Composer, attachments and queue | `chat/composer/*`, `chat/queue/chat-queue-actions` and `use-queue-persistence` |
| Transcript, paging and scroll position | `chat/transcript/transcript-message-list`, `use-transcript-paging` and `use-transcript-effects` |
| Workspace navigation, files, terminals and drafts | `workspace/*pane`, `workspace-navigation-actions`, `workspace-document-actions` |
| Sidebar, routes and dialogs | `app-shell/sidebar-*`, `shell-route-actions`, `chat/session/*dialog` |
| Model, mode and account lifecycle | Chat model and mode modules, `settings/sections/shell-settings-panel` and `account/use-shell-identity` |

The shell still wires feature callbacks, provides contexts and decides which
surfaces are visible. It does not own feature-specific API workflows. Keep
one composer mount and preserve the declared dependencies and relative order
of scope-sensitive effects when changing the wiring.

Provider-specific server code lives in `server/providers/<provider-key>/`:
`adapter.ts` defines a provider’s execution entry when it has its own adapter;
other files are named after the responsibility they own (for example
`codex/account.ts`, `claude-code/cli-login.ts` and `cursor/runtime.ts`).
`adapters/index.ts` remains the shared execution dispatcher.
Shared protocols (ACP), provider and model registries, availability,
connections and installed runtime management stay outside provider folders.
A provider’s source folder is independent of whether it is available in Metis
or where its executable and saved profiles are installed.

When moving files, also check test fixture strings, CSS scan paths, ESM worker
URLs, native package validation, updater compatibility, package manifests and
service unit templates. Compare the same observable contract before and after;
a passing TypeScript check alone cannot validate runtime-resolved entry points.

When a moved directory shares a name with ignored runtime data, check the
expected new paths in the staged tree and build from a clean Git export. A
working-directory build can silently include ignored files absent from the patch.
