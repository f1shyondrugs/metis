#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: pnpm release vX.Y.Z[-prerelease]

Pushes an annotated release tag. CI builds, verifies and publishes the installers
and prebuilt packages together after every platform passes.
EOF
}
tag="${1:-}"
if [[ "$tag" == "-h" || "$tag" == "--help" || -z "$tag" ]]; then
  usage
  [[ -n "$tag" ]] && exit 0
  exit 2
fi
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || { echo "Invalid release tag: $tag" >&2; exit 2; }
expected_version="${tag#v}"
package_version="$(node -p 'require("./package.json").version')"
[[ "$package_version" == "$expected_version" ]] || { echo "package.json is $package_version but the tag is $tag" >&2; exit 2; }
command -v gh >/dev/null || { echo "gh CLI is required" >&2; exit 2; }
gh auth status >/dev/null
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
owner="${repo%%/*}"
login="$(gh api user --jq .login)"
[[ "$login" == "$owner" ]] || { echo "GitHub login $login does not match repository owner $owner" >&2; exit 2; }
[[ -z "$(git status --porcelain)" ]] || { echo "Working tree must be clean before releasing." >&2; exit 2; }
if git rev-parse --verify "refs/tags/$tag" >/dev/null 2>&1 ||
   git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null 2>&1; then
  echo "Release tag already exists: $tag" >&2
  exit 2
fi
echo "Running release checks as $(git config user.name) <$(git config user.email)>"
pnpm test:release
pnpm exec tsx --test tests/release-manifest.test.ts tests/github-releases.test.ts
git tag -a "$tag" -m "Metis AI $tag"
git push --atomic origin HEAD:master "$tag"
echo "Pushed ${tag}; native-packages.yml publishes only after every platform succeeds."
