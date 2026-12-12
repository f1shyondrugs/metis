#!/usr/bin/env bash
# Stamp a Metis release into the metis-server-bin AUR draft: tag, version,
# architectures and checksums, then regenerate .SRCINFO.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: stamp-release.sh --tag vX.Y.Z [options]

  --tag TAG           release tag, for example v1.2.3 or v1.2.3-rc.1
  --repo PATH         repository path on the release host, for example OWNER/REPO
  --forge URL         https base URL of the release host
  --arch LIST         comma-separated: x86_64,aarch64 (default: both)
  --from-dir DIR      offline: read the .sha256 files from DIR instead of downloading
  --pkgrel N          package release (default: 1 for a new version, else unchanged)
  --package-dir DIR   package directory (default: metis-server-bin next to this script)
  --skip-srcinfo      do not regenerate .SRCINFO (for hosts without makepkg)

--repo and --forge default to METIS_AUR_REPO and METIS_AUR_FORGE, then to the
values already set in the PKGBUILD. makepkg does not run as root.
EOF
}

log() { printf '%s stamp-release %s: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" >&2; }
die() { log "$1" "$2"; exit 1; }

tag='' repo="${METIS_AUR_REPO:-}" forge="${METIS_AUR_FORGE:-}" arches='x86_64,aarch64'
from_dir='' pkgrel='' skip_srcinfo=0
package_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/metis-server-bin"

while (($#)); do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --skip-srcinfo) skip_srcinfo=1; shift; continue ;;
    --tag|--repo|--forge|--arch|--from-dir|--pkgrel|--package-dir)
      (($# >= 2)) || die STAMP_USAGE "$1 needs a value" ;;
    *) usage >&2; die STAMP_USAGE "unknown argument: $1" ;;
  esac
  case "$1" in
    --tag) tag=$2 ;;
    --repo) repo=$2 ;;
    --forge) forge=$2 ;;
    --arch) arches=$2 ;;
    --from-dir) from_dir=$2 ;;
    --pkgrel) pkgrel=$2 ;;
    --package-dir) package_dir=$2 ;;
  esac
  shift 2
done

pkgbuild="$package_dir/PKGBUILD"
[[ -f $pkgbuild ]] || die STAMP_NO_PKGBUILD "no PKGBUILD in $package_dir"
current() { sed -n "s/^$1=\([^ #]*\).*/\1/p" "$pkgbuild" | head -n 1 | tr -d "'"; }
[[ -n $repo ]] || repo=$(current _repo)
[[ -n $forge ]] || forge=$(current _forge)

# Everything below ends up in a file that bash sources, so only accept plain values.
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die STAMP_BAD_TAG "--tag must look like v1.2.3 or v1.2.3-rc.1, got '$tag'"
[[ $repo =~ ^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)+$ ]] || die STAMP_BAD_REPO "--repo must look like OWNER/REPO, got '$repo'"
[[ $forge =~ ^https://[A-Za-z0-9._-]+(:[0-9]+)?(/[A-Za-z0-9._-]+)*$ ]] || die STAMP_BAD_FORGE "--forge must be an https URL, got '$forge'"
[[ -z $pkgrel || $pkgrel =~ ^[1-9][0-9]*$ ]] || die STAMP_BAD_PKGREL "--pkgrel must be a positive number"
if [[ -z $from_dir ]]; then
  [[ $repo != OWNER/REPO && $forge != *.invalid ]] || die STAMP_PLACEHOLDER "set --repo and --forge before downloading"
fi
((skip_srcinfo)) || command -v makepkg >/dev/null || die STAMP_NO_MAKEPKG "makepkg not found; run on Arch or pass --skip-srcinfo"
((skip_srcinfo)) || ((EUID != 0)) || die STAMP_ROOT "makepkg does not run as root; use a normal user"

IFS=',' read -r -a arch_list <<<"$arches"
((${#arch_list[@]})) || die STAMP_BAD_ARCH "--arch is empty"
declare -A sums=()
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Collect and check every checksum before touching the PKGBUILD.
for arch in "${arch_list[@]}"; do
  case $arch in
    x86_64) release_arch=x64 ;;
    aarch64) release_arch=arm64 ;;
    *) die STAMP_BAD_ARCH "unknown architecture '$arch'" ;;
  esac
  [[ -z ${sums[$arch]:-} ]] || die STAMP_BAD_ARCH "architecture '$arch' listed twice"
  name="metis-server-$tag-linux-$release_arch.tar.gz"
  if [[ -n $from_dir ]]; then
    [[ -f $from_dir/$name.sha256 ]] || die STAMP_MISSING_SHA256 "$from_dir/$name.sha256 does not exist"
    cp -- "$from_dir/$name.sha256" "$work/$name.sha256"
  else
    url="$forge/$repo/releases/download/$tag/$name.sha256"
    status=0
    curl --fail --silent --show-error --location --proto '=https' --max-time 60 --max-filesize 4096 \
      --output "$work/$name.sha256" -- "$url" || status=$?
    ((status == 0)) || die STAMP_DOWNLOAD "curl exit $status for $url"
  fi
  read -r digest listed _ <"$work/$name.sha256" || [[ -n ${digest:-} ]] || die STAMP_BAD_SHA256 "$name.sha256 is empty"
  [[ $digest =~ ^[0-9a-f]{64}$ ]] || die STAMP_BAD_SHA256 "$name.sha256 does not start with a sha256 digest"
  listed=${listed#\*}
  [[ -z $listed || ${listed##*/} == "$name" ]] || die STAMP_BAD_SHA256 "$name.sha256 is for '$listed'"
  sums[$arch]=$digest
done

# pacman versions cannot contain '-'; 1.2.3rc.1 still sorts before 1.2.3.
pkgver=${tag#v}
pkgver=${pkgver//-/}
[[ -n $pkgrel ]] || { [[ $(current pkgver) == "$pkgver" ]] && pkgrel=$(current pkgrel) || pkgrel=1; }

next="$work/PKGBUILD"
cp -- "$pkgbuild" "$next"
set_line() { # key, replacement line
  grep -q "^$1=" "$next" || die STAMP_PKGBUILD_LAYOUT "PKGBUILD has no line '$1='"
  sed -i "s|^$1=.*|$2|" "$next"
}
set_line _forge "_forge='$forge'"
set_line _repo "_repo='$repo'"
set_line _tag "_tag='$tag'"
set_line pkgver "pkgver=$pkgver"
set_line pkgrel "pkgrel=$pkgrel"
quoted_arches=''
for arch in "${arch_list[@]}"; do
  quoted_arches+="${quoted_arches:+ }'$arch'"
  set_line "sha256sums_$arch" "sha256sums_$arch=('${sums[$arch]}')"
done
set_line arch "arch=($quoted_arches)"

# Checksums of the files kept next to the PKGBUILD.
local_sources=$(cd "$package_dir" && bash -c 'source ./PKGBUILD && printf "%s\n" "${source[@]}"')
local_sums=''
while IFS= read -r file; do
  [[ -f $package_dir/$file ]] || die STAMP_MISSING_SOURCE "$file is listed in source=() but missing"
  digest=$(sha256sum -- "$package_dir/$file")
  local_sums+="${local_sums:+ }'${digest%% *}'"
done <<<"$local_sources"
set_line sha256sums "sha256sums=($local_sums)"

cp -- "$next" "$pkgbuild"
log STAMP_PKGBUILD "tag=$tag pkgver=$pkgver pkgrel=$pkgrel arch=$arches"

if ((skip_srcinfo)); then
  log STAMP_SRCINFO_SKIPPED ".SRCINFO is now out of date; run 'makepkg --printsrcinfo > .SRCINFO' on Arch"
else
  (cd "$package_dir" && makepkg --printsrcinfo) >"$work/SRCINFO" || die STAMP_SRCINFO "makepkg --printsrcinfo failed"
  cp -- "$work/SRCINFO" "$package_dir/.SRCINFO"
  log STAMP_SRCINFO "regenerated"
fi
