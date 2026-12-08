#!/usr/bin/env bash
# Assemble install assets only after CI has verified the platform packages.
set -euo pipefail
tag="${1:?release tag}"
repo="${2:?repository}"
out="${3:?output directory}"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || exit 2
mkdir -p "$out"
git archive --format=tar.gz --prefix="metis-ai-${tag#v}/" "$tag" > "$out/metis-ai-${tag}.tar.gz"
cp public/install/install.sh "$out/metis-install.sh"
cp public/install/install.ps1 "$out/metis-install.ps1"
cp public/install/linux.sh "$out/metis-linux.sh"
cp public/install/macos.sh "$out/metis-macos.sh"
cp public/install/windows.ps1 "$out/metis-windows.ps1"
(
  cd "$out"
  sha256sum ./*.tar.gz ./metis-*.sh ./metis-*.ps1 | sed 's@  \./@  @' > SHA256SUMS
  sha256sum --check --strict SHA256SUMS
)
{
  echo "## What's new"
  echo
  awk -v ver="${tag#v}" '$0 ~ "^## v" ver " " {p=1; next} p && /^## / {exit} p {print}' CHANGELOG.md
  bash scripts/release-install-notes.sh "$tag" "$repo"
} > "$out/release-notes.md"
