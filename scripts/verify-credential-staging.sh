#!/usr/bin/env bash
# Rebuilds the credential-service staging of the A/B updater (stage_credential_runtime in
# metis-ab.py) in a temp directory and runs the same strict tsc check. Read-only for the
# repository; run it before `metis-ab.py update <sha>`. Exit 0 = the step will type-check.
# Checks the files of this checkout, so run it on a clean checkout of the commit to deploy.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
node="${NODE:-/root/metis-ai/.runtime/node/bin/node}"
[[ -x "$node" ]] || node="$(command -v node)" || { echo "verify-credential-staging: node not found" >&2; exit 2; }

# Mirrors MODULAR_CREDENTIAL_FILES in metis-ab.py. tests/credential-staging-closure.test.mjs
# keeps this list and the import closure in step.
files=(
  features/settings/sections/named-vault-contract.ts
  server/auth/protected-login-contract.ts
  server/auth/protected-login-errors.ts
  server/auth/url-security.ts
  server/devices/native-isolation-policy.ts
  server/workspaces/browser-redaction.ts
  server/workspaces/browser-screenshot-policy.ts
  server/workspaces/browser-secure-input.ts
  shared/contracts/credential-vault.ts
)

[[ -f "$repo/node_modules/typescript/bin/tsc" ]] || { echo "verify-credential-staging: run pnpm install first (typescript missing)" >&2; exit 2; }
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

mkdir -p "$stage/services"
cp -a "$repo/services/browser-login" "$stage/services/browser-login"
for file in "${files[@]}"; do
  [[ -f "$repo/$file" ]] || { echo "verify-credential-staging: allowlisted file missing: $file" >&2; exit 1; }
  mkdir -p "$stage/$(dirname "$file")"
  cp -a "$repo/$file" "$stage/$file"
done
printf '{"private":true}\n' > "$stage/package.json"
ln -s "$repo/node_modules" "$stage/node_modules"

status=0
(cd "$stage" && "$node" node_modules/typescript/bin/tsc --noEmit --strict --target es2022 --module esnext \
  --moduleResolution bundler --esModuleInterop --skipLibCheck --allowImportingTsExtensions \
  services/browser-login/server.ts) || status=$?
echo "verify-credential-staging: tsc exit $status (commit $(git -C "$repo" rev-parse --short=10 HEAD 2>/dev/null || echo unknown))"
exit "$status"
