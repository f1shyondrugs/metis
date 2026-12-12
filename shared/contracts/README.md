# shared/contracts

Data shapes and protocols that cross the client/server boundary.

Layer rule: pure types and pure functions; imports nothing from `server/` or `features/`.

Entry files:

- `store-types.ts`: types of the JSON store. `server/db/types.ts` only re-exports it, so import from here for new code.
- `tool-display/`: how tool calls are displayed in chat (`action`, `canvas-preview`, `enrichment`, `format`, `headline`, `layout`, `message-merge`, `payload`, `status`).
- `tool-call-display.ts`: barrel over `tool-display/*`; existing imports keep working.
- `calendar/`: calendar contracts.
- `container-runtime.ts`: detects the container image (`METIS_RUNTIME=docker`) and holds its "not available here" messages.
- `package-managed.ts`: detects a package-manager installation (`METIS_UPDATE_MANAGED_BY=pacman`) and blocks in-app updates there.

Conventions:

- Add a type here when both sides need it; keep route paths and wire formats stable.
- Do not add behaviour that touches persistence, network or the DOM.
