# Metis Agent Rules

Project documentation is under [`docs/README.md`](./docs/README.md). Current
open production issues: [`docs/PRODUCTION-AUDIT.md`](./docs/PRODUCTION-AUDIT.md).
Do not stop live Metis systemd units as a side effect of a test.

## Provider And Model Contract

- Never hardcode a model, provider capability, context window, parameter value,
  usage limit, tool contract, or provider-specific default in UI code, prompts,
  runners, or fallback branches.
- Model metadata must flow from the provider registry contract and, whenever a
  connection supports discovery, the provider's live discovery response.
- Live discovery is authoritative for model IDs, display names, context,
  reasoning/effort values, fast mode, vision, tools, MCP, browser, skills,
  subagents, and usage sources. Merge only explicit registry metadata for the
  same provider/model family; never infer correctness from a model-name regex.
- Unknown or missing capabilities must stay unknown and be shown as unavailable.
  Do not silently invent a default, quota, context size, reasoning level, or
  tool.
- Every model switch and every run must validate persisted parameters against
  the selected model contract. Metis-only parameters must never be forwarded
  to a provider.
- Provider adapters must use the canonical Metis MCP contract. Do not add
  native file, shell, browser, task, or subagent tools as an undocumented
  fallback.

## Product UI Language

- Built-in interface text, labels, accessibility text, system forms, errors and default templates are English, regardless of the browser or conversation language.
- Format generated interface dates and numbers with an explicit English locale while preserving the user's time zone.
- Preserve user-authored chats, notes, task names and other content. Multilingual input recognition, search aliases and responses in the user's requested language remain supported.

## Change Requirements

- When adding or changing a provider/model contract, update the typed registry,
  discovery merge, model-parameter validation, and focused tests together.
- Do not add a model to a picker only to make a UI test pass.
- Prefer a clear "not available" state over a fabricated value.
- Keep this policy synchronized with any future `CLAUDE.md`, `GEMINI.md`,
  `CODEX.md`, or other repository agent instruction file.

## Repository map

Start here when you do not know where code lives. Details and the rules behind
the layers: `docs/MODULE-ARCHITECTURE.md`; enforcement:
`tests/module-architecture.test.ts`.

### Folders

| Folder | Purpose |
| --- | --- |
| `app/` | Next.js pages, layouts and entry points (`app/c`, `app/p`, `app/share`, `app/skills`, `app/desktop-assistant`, `app/desktop-overlay`) |
| `app/api/` | HTTP routes. Thin: auth, parse, call a facade in `server/<area>`, map status (see `app/api/README.md`) |
| `features/<area>/` | Client UI and client-side state per product area (`chat`, `settings`, `notebooks`, `workspace`, `calendar`, `automations`, `projects`, `devices`, `account`, `agents`, `app-shell`, `sharing`, `skills`, `auth`, `onboarding`) |
| `server/<area>/` | Server-only code: persistence (`db`), auth, `providers`, `chats`, `runtime`, `settings`, `updates` and the other areas |
| `server/providers/<key>/` | One folder per provider (`codex`, `claude-code`, `cursor`, `google`, `ollama`, ...); registry, runner and ACP stay outside it |
| `shared/` | Code used by both sides: `contracts`, `domain/<area>`, `utils`, `ui`, `editor`, `attachments`, `model-picker`, `references`, `sharing`, `visualization`, `generated` |
| `packages/mcp-gateway/` | The MCP gateway module (`packages/mcp-gateway/index.mjs`, `packages/mcp-gateway/cli.mjs`; code under `src/{dispatch,policy,registry,transport,tools}`) |
| `services/` | Independently launched service processes (browser login, secure console, Claude enrollment, native runtime) |
| `remote-client/`, `integrations/`, `install/`, `deploy/`, `patches/`, `public/` | Remote client sources, integrations, installer, deployment templates, dependency patches, static assets |
| `scripts/` | Repository tooling (for example `scripts/list-unwired-tests.mjs`) |
| `tests/` | Integration and regression tests; see `tests/README.md` |
| `docs/` | Documentation index: `docs/README.md` |

### Layer direction

- `shared/` imports neither `server/` nor `features/` (runtime, `import type` or `import("...")`).
- `server/` imports nothing from `features/`.
- Logic that both sides need is pure and lives in `shared/domain/<area>/`.
- Provider-specific server code lives in `server/providers/<key>/`.
- `app/api/**` routes call `server/<area>` and do not hold domain logic.

### Task to start files

| Task | Start here |
| --- | --- |
| New API route | `app/api/<area>/route.ts` plus a facade function in `server/<area>/` |
| Provider integration | `server/providers/<key>/` (shared dispatcher: `server/providers/adapters/index.ts`, registry: `server/providers/registry.ts`) |
| MCP gateway tool | `packages/mcp-gateway/src/tools/` (handlers merged in `packages/mcp-gateway/src/tools/handlers.mjs`; schemas are `*-catalog.mjs` files collected by `packages/mcp-gateway/src/dispatch/tool-catalog.mjs`) |
| MCP gateway authorization or dispatch order | `packages/mcp-gateway/src/dispatch/gateway-core.mjs`, test `tests/gateway-dispatch-order.test.mjs` |
| Settings pane | `features/settings/sections/` and `features/settings/navigation/settings-pane.tsx` |
| Chat composer | `features/chat/composer/` |
| Chat run, streaming and status | `features/chat/run/` |
| Transcript rendering | `features/chat/transcript/` |
| Types of the JSON store | `shared/contracts/store-types.ts` (`server/db/types.ts` is only a re-export shim) |
| Tool display in chat | `shared/contracts/tool-display/` (`shared/contracts/tool-call-display.ts` is a barrel) |
| Pure logic used by server and features | `shared/domain/<area>/` |
| Notebook, calendar or automation UI | `features/notebooks/`, `features/calendar/`, `features/automations/` |
| Write or wire a test | `tests/README.md`; check with `node scripts/list-unwired-tests.mjs` |

Paths in the table are verified; when a folder has many files, list it before
opening files.

### Commands

- `pnpm -s typecheck` runs `tsc --noEmit`.
- `pnpm -s test:architecture` runs the layer-rule and test-wiring tests plus
  related UI contracts.
- `node scripts/list-unwired-tests.mjs` must report `unaccounted=0`
  (`--all` and `--json` give details).
- Run heavy commands (build, full test runs) in a dedicated working folder and
  under resource limits, for example via `systemd-run` with `MemoryMax` and
  `CPUQuota`.

### Project rules for every change

- Do not hardcode real domains, origins, CDN hosts or instance URLs in product
  code. Use trusted configuration or validated discovery. Synthetic domains in
  tests are fine.
- Do not stop or restart live Metis services as a side effect of a task.
- Do not commit generated output, `node_modules` or symlinks to it.
- Never log secrets; everything with effect (jobs, waits, aborts, settings
  changes) must be traceable in logs.

### Git workflow

- Long-lived branches: `master` (release), `pre-release` (release candidates),
  `development` (nightly integration; everything lands here first).
- Every change gets a short-lived branch from an up-to-date `development`, named
  `feature/<name>`, `fix/<name>`, `refactor/<name>` or `docs/<name>`. Use one
  git worktree per branch for parallel work.
- Make small commits with imperative English messages.
- Before merging, run typecheck, `pnpm test:architecture`,
  `node scripts/list-unwired-tests.mjs` and the focused tests.
- Merge into `development` (fast-forward when possible), then delete the branch
  locally and on the remote and remove its worktree, so no feature branches linger.
- Promote `development` → `pre-release` → `master` fast-forward only, and only on
  the owner's explicit instruction.
- Cut releases and tags from `master` (stable) or `pre-release` (prerelease tags).
- Never push, deploy or force-push without explicit instruction.
- Protected branches: `master`, `pre-release`, `development`, `backup/*`,
  `stable/*`, `release/*`.
