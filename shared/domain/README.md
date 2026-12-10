# shared/domain

Pure domain logic and types used by both `server/` and `features/`.

Layer rule: at runtime nothing in here imports `features/` or `server/`. Enforced by `tests/module-architecture.test.ts`.

Areas: `account`, `agents`, `chat`, `devices`, `notebooks`, `projects`, `settings`, `workspace`. One folder per area, named like the matching `server/<area>` and `features/<area>`.

When to put code here:

- A server module and a client module need the same calculation, parser or type.
- The code has no I/O: no database, no fetch, no filesystem, no React.

Otherwise keep it in the owner (`server/<area>` or `features/<area>`).

Conventions:

- Small files named after the responsibility; no barrel unless an old import path must stay valid.
- Add a unit test under `tests/` and make sure it is wired (`node scripts/list-unwired-tests.mjs`).
