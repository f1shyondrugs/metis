# features

Client UI and client-side state, one folder per product area: `account`, `agents`, `app-shell`, `auth`, `automations`, `calendar`, `chat`, `devices`, `notebooks`, `onboarding`, `projects`, `settings`, `sharing`, `skills`, `workspace`.

Layer rule: `features/` may import `shared/` and call `app/api` over HTTP. Server modules import nothing from here, and `shared/` does not import from here. Enforced by `tests/module-architecture.test.ts`; background in `docs/MODULE-ARCHITECTURE.md`.

Entry points:

- `chat/` is split into `approvals`, `composer`, `queue`, `run`, `session`, `transcript`.
- `settings/`: `navigation` (start at `features/settings/navigation/settings-pane.tsx`), `providers`, `sections` (one file group per pane).
- `app-shell/app-shell.tsx` composes the other features through explicit callbacks and state contracts.
- `workspace/` covers documents, browser, files, terminals and desktops.

Conventions:

- Put code in the feature that owns the operation; extract to `shared/` when another side needs the same contract.
- Compose features in the shell with callbacks or small state contracts, not a global store.
