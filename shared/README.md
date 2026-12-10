# shared

Code that both `features/` (client) and `server/` use.

Layer rule: `shared/` imports neither `server/` nor `features/`, in any form (runtime, `import type`, `import("...")`). A type that shared code needs is defined here and re-exported by its former owner. `tests/module-architecture.test.ts` enforces this with a shrink-only allowlist; do not add entries, move the module instead.

Folders:

- `contracts/`: types and protocols shared across the boundary (see `shared/contracts/README.md`).
- `domain/<area>/`: pure logic and types for server and features (see `shared/domain/README.md`).
- `utils/`: small generic helpers (`number`, `record`, `sleep`).
- `ui/`, `editor/`, `forms/`, `visualization/`: presentation building blocks.
- `attachments/`, `references/`, `sharing/`, `model-picker/`: cross-feature client contracts and views.
- `generated/`: generated sources; do not edit by hand.

Conventions:

- Prefer the feature or server area that owns an operation; extract here only when both sides need the same contract.
- No fetch timing, persistence or permissions here; those stay with the owner.
