# server

Server-only code: persistence, authentication, provider execution and domain operations. Nothing here runs in the browser.

Layer rule: `server/` never imports `features/` (runtime, `import type` or `import("...")`). Logic that the client also needs is pure and lives in `shared/domain/<area>/`. Enforced by `tests/module-architecture.test.ts`; background in `docs/MODULE-ARCHITECTURE.md`.

Areas (one folder each): `account`, `agents`, `auth`, `automations`, `calendar`, `chats`, `db`, `devices`, `notebooks`, `projects`, `providers`, `questions`, `runtime`, `settings`, `skills`, `updates`, `workspaces`.

Entry points:

- `app/api/**` routes call functions of these areas; they are the facades.
- `db/` holds the JSON-store and SQLite access. Store types live in `shared/contracts/store-types.ts`; `db/types.ts` only re-exports them.
- `providers/<key>/` holds provider-specific code (`codex`, `claude-code`, `cursor`, `google`, `ollama`, ...). Shared parts stay outside: `server/providers/registry.ts`, `server/providers/runner.ts`, `server/providers/discovery.ts`, `server/providers/adapters/index.ts`.

Conventions:

- Keep import cycles out: extract a small leaf module (for example `db/global-settings.ts`) or import from the defining module instead of a barrel.
- Do not hardcode real domains, origins or instance URLs.
- Log everything with effect, never secrets.
