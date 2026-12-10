# Tests

## Run a single test

| Type | Command |
| --- | --- |
| `*.test.ts`, `*.test.tsx`, `*.test.mjs` | `pnpm exec tsx --test tests/<name>.test.ts` |
| Native ESM without TS imports | `node --test tests/<name>.test.mjs` |
| `*.test.py` | `python3 -B tests/<name>.test.py` |
| `*.browser.tsx`, `*.preview.mjs` | Manual UI system (headless browser needed); not part of the wired suites |

`tests/helpers/` and `tests/fixtures/` hold shared support code, not tests.

## Rule: a new test file is wired or in the manifest

Every `tests/**/*.test.{ts,tsx,mjs}` and `*.test.py` file must be reachable from
a `package.json` script, a `.github/workflows/*.yml` file or a `scripts/*`
runner. If it cannot run reliably yet, list it in `tests/unwired-manifest.json`:

```json
{ "entries": { "tests/x.test.ts": { "reason": "red", "note": "One-line justification" } } }
```

Valid reasons: `red`, `live`, `env`, `needs-browser`, `manual`, `dead-candidate`.
Wiring is checked by `tests/test-wiring.test.ts` (part of `pnpm run test:architecture`).
Remove the manifest entry as soon as the test is wired.

## Find unwired tests

```
node scripts/list-unwired-tests.mjs          # unaccounted files only; exit 1 if any
node scripts/list-unwired-tests.mjs --all    # every unwired file, including manifest entries
node scripts/list-unwired-tests.mjs --json   # machine-readable result
```

Green, previously unwired tests run via `pnpm run test:unwired-green`
(groups `:1` to `:4` plus `:py`). Use `pnpm run test` for the full chain.

After adding, moving or deleting test files, run `node scripts/list-unwired-tests.mjs`.
It must report no unaccounted files; otherwise wire the test or fix its manifest entry.
