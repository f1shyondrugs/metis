# Contributing to Metis AI

Thanks for helping improve Metis AI. Metis is developed directly on `master` by
the maintainers; there are no feature branches or pull requests. Please open an
issue to report bugs or propose changes.

## Before you start

1. Check existing issues.
2. For larger changes, open an issue first so the direction can be discussed.
3. Read [`SECURITY.md`](./SECURITY.md) before reporting a security concern.
4. Read [`docs/README.md`](./docs/README.md). Architecture and operator notes live under `docs/`.
5. Never include `.env`, credentials, API keys, databases or runtime state in a
   commit.

## Local setup

```bash
git clone https://github.com/f1shyondrugs/metis.git
cd metis
pnpm install
cp .env.example .env
pnpm dev
```

Use a dedicated local data directory and test credentials. Do not point local
development at production data or provider accounts that other people depend
on.

## Making changes (maintainers)

- Keep changes focused and avoid unrelated formatting churn.
- Follow the existing TypeScript, React and Tailwind conventions.
- Keep user-facing text in English unless a localized string is explicitly
  required.
- Preserve authentication, authorization and secret-handling boundaries.
- Update the README or relevant package documentation when behavior or setup
  changes.
- Add or update tests for provider, storage, security and API behavior where
  appropriate.

## Validation

Run the checks relevant to your change. For a broad change, run the complete
set:

```bash
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

If a check cannot run in your environment, say so explicitly instead of
silently omitting it.

## Commit messages

Use concise imperative messages, for example:

```text
Add provider connection validation
Fix shared chat password handling
Improve browser workspace empty state
```

## Reporting bugs

Open an issue with:

- Reproduction steps
- Expected and actual behavior
- Relevant logs with secrets removed
- Browser, operating system and Node.js version
- A minimal reproduction or failing test when possible

Do not disclose security vulnerabilities in a public issue. Follow the
reporting instructions in [`SECURITY.md`](./SECURITY.md).
