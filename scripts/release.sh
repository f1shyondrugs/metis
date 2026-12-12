#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: pnpm release vX.Y.Z[-prerelease] [--dry-run]
       pnpm release vX.Y.Z[-prerelease] --check-docker

Release gate. Pushes an annotated release tag only when ALL of these hold:
  - the checkout is a clean `master` that equals origin/master
  - typecheck, architecture/wiring checks, updater/installer tests and the
    release-contract test pass
  - the production build passes
CI then builds, verifies and publishes the installers and prebuilt packages
together after every platform passes.

Pre-stages use prerelease tags (vX.Y.Z-rc.N) from the same green master.
--dry-run runs every check but creates no tag and pushes nothing.

The container image is built after publication (docker-image.yml), so it is not
a gate. Once that workflow is done, --check-docker downloads the published
metis-docker.sh, metis-docker.ps1 and digest list and checks that they match the
release tag. It runs no gate and never creates, pushes or uploads anything.
EOF
}

tag=""
dry_run=0
check_docker=0
for argument in "$@"; do
  case "$argument" in
    -h|--help) usage; exit 0 ;;
    --dry-run) dry_run=1 ;;
    --check-docker) check_docker=1 ;;
    -*) echo "Unknown option: $argument" >&2; usage >&2; exit 2 ;;
    *) [[ -z "$tag" ]] || { echo "Only one release tag may be given." >&2; exit 2; }; tag="$argument" ;;
  esac
done
if [[ -z "$tag" ]]; then
  usage >&2
  exit 2
fi

[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || { echo "Invalid release tag: $tag" >&2; exit 2; }
expected_version="${tag#v}"

# --- Optional post-release check of the container image assets (read-only). ---
docker_log() { printf '%s [release-docker] %s\n' "$(date -u +%FT%TZ)" "$*"; }
docker_fail() { docker_log "ERROR $1: $2 (tag=$tag)" >&2; exit 1; }
if [[ "$check_docker" == 1 ]]; then
  command -v gh >/dev/null || { echo "gh CLI is required" >&2; exit 2; }
  assets="$(mktemp -d)"
  trap 'rm -rf -- "$assets"' EXIT
  digests="metis-docker-$tag.digests.txt"
  gh release download "$tag" --dir "$assets" \
    --pattern metis-docker.sh --pattern metis-docker.sh.sha256 \
    --pattern metis-docker.ps1 --pattern metis-docker.ps1.sha256 \
    --pattern "$digests" --pattern "$digests.sha256" ||
    docker_fail DOCKER_DOWNLOAD_FAILED "could not download the container image assets"
  for name in metis-docker.sh metis-docker.ps1 "$digests"; do
    [[ -f "$assets/$name" && -f "$assets/$name.sha256" ]] ||
      docker_fail DOCKER_ASSET_MISSING "$name or $name.sha256 is not attached to the release"
    # The checksum file must name this asset, not some other file.
    [[ "$(awk '{print $2}' "$assets/$name.sha256")" == "$name" ]] &&
      (cd "$assets" && sha256sum --check --status "$name.sha256") ||
      docker_fail DOCKER_CHECKSUM "$name does not match its .sha256"
  done
  image="$(sed -n 's/^DEFAULT_IMAGE="\(.*\)"$/\1/p' "$assets/metis-docker.sh")"
  reference="${image%@*}"
  digest="${image##*@}"
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] ||
    docker_fail DOCKER_IMAGE_MISSING "metis-docker.sh has no digest-pinned default image"
  [[ "$reference" == *:"$tag" ]] ||
    docker_fail DOCKER_TAG_MISMATCH "metis-docker.sh installs $reference"
  grep -qxF -- "\$DefaultImage = '$image'" "$assets/metis-docker.ps1" ||
    docker_fail DOCKER_INSTALLER_MISMATCH "metis-docker.ps1 does not install the same image as metis-docker.sh"
  awk -v digest="$digest" '$3 != digest { bad = 1 } { seen[$2] = 1 }
    END { exit !(NR == 2 && !bad && seen["linux/amd64"] && seen["linux/arm64"]) }' "$assets/$digests" ||
    docker_fail DOCKER_DIGEST_MISMATCH "$digests does not list linux/amd64 and linux/arm64 for $digest"
  docker_log "OK image=$image"
  exit 0
fi

package_version="$(node -p 'require("./package.json").version')"
[[ "$package_version" == "$expected_version" ]] || { echo "package.json is $package_version but the tag is $tag" >&2; exit 2; }

# Stable releases need their CHANGELOG section; release-assets.sh publishes it as the notes.
if [[ "$tag" != *-* ]] && ! grep -q "^## v${expected_version} " CHANGELOG.md 2>/dev/null; then
  echo "CHANGELOG.md has no '## v${expected_version} — <date>' section; add it before releasing a stable version." >&2
  exit 2
fi

# --- Gate 1: repository state (read-only; nothing is fetched or changed). ---
branch="$(git symbolic-ref --short -q HEAD || true)"
[[ "$branch" == "master" ]] || { echo "Releases are cut from master only (current: ${branch:-detached HEAD})." >&2; exit 2; }
[[ -z "$(git status --porcelain)" ]] || { echo "Working tree must be clean before releasing." >&2; exit 2; }
head_commit="$(git rev-parse HEAD)"
remote_master="$(git ls-remote origin refs/heads/master | awk 'NR==1 {print $1}')"
[[ -n "$remote_master" ]] || { echo "Could not read origin/master; check the network and the origin remote." >&2; exit 2; }
if [[ "$remote_master" != "$head_commit" ]]; then
  echo "master ($head_commit) is not in sync with origin/master ($remote_master). Push or pull first; a release is cut from exactly what is on origin." >&2
  exit 2
fi
if git rev-parse --verify "refs/tags/$tag" >/dev/null 2>&1 ||
   git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null 2>&1; then
  echo "Release tag already exists: $tag" >&2
  exit 2
fi

# --- Gate 2: GitHub identity (read-only). ---
command -v gh >/dev/null || { echo "gh CLI is required" >&2; exit 2; }
gh auth status >/dev/null
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
owner="${repo%%/*}"
login="$(gh api user --jq .login)"
[[ "$login" == "$owner" ]] || { echo "GitHub login $login does not match repository owner $owner" >&2; exit 2; }

# --- Gate 3: green checks. The first failure stops the release. ---
gate() {
  local label="$1"
  shift
  echo "==> release gate: $label"
  "$@" || { echo "Release gate failed: $label. No tag was created and nothing was pushed." >&2; exit 1; }
}
echo "Running release checks as $(git config user.name) <$(git config user.email)>"
gate "typecheck" pnpm -s typecheck
gate "architecture and test wiring" pnpm -s test:architecture
gate "no unwired tests" node scripts/list-unwired-tests.mjs
# Read-only for the tree: rebuilds the A/B updater's credential staging in TMPDIR and type-checks it.
gate "credential staging closure (A/B updater)" bash scripts/verify-credential-staging.sh
gate "updater and installer tests" node --test tests/package-update.test.mjs tests/update-failure-modes.test.mjs tests/installer-preflight.test.mjs tests/release-gate.test.mjs
gate "release and update manifest tests" pnpm exec tsx --test tests/release-manifest.test.ts tests/github-releases.test.ts tests/update-schedule.test.ts tests/installers.test.ts
gate "release contract" pnpm -s test:release
# `next build` rewrites the generated route-types path in next-env.d.ts. The tree was
# verified clean above, so restore that one file; every other change still aborts below.
build_production() {
  local rc=0
  pnpm -s build || rc=$?
  git diff --quiet -- next-env.d.ts || git checkout -q -- next-env.d.ts
  return "$rc"
}
gate "production build" build_production

# The checks must not have modified the tracked tree or moved master.
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "The checks modified tracked files; release aborted." >&2; exit 1; }
[[ "$(git rev-parse HEAD)" == "$head_commit" ]] || { echo "HEAD moved during the checks; release aborted." >&2; exit 1; }

if [[ "$dry_run" == 1 ]]; then
  echo "Dry run: every gate passed for $tag at $head_commit. No tag was created and nothing was pushed."
  exit 0
fi

git tag -a "$tag" -m "Metis AI $tag"
git push --atomic origin HEAD:master "$tag"
echo "Pushed ${tag}; native-packages.yml publishes only after every platform succeeds."
echo "When docker-image.yml has finished, run: pnpm release ${tag} --check-docker"
