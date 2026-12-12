#!/usr/bin/env bash
# Write the release copy of install/docker.sh or install/docker.ps1 (chosen by the <in>
# suffix) with a published image as its default. Works offline and reads only <in>.
# The repository copies keep the default image empty.
#
#   scripts/stamp-docker-installer.sh [--dry-run] <registry>/<repository>:<tag>@sha256:<digest> <in> <out>
set -euo pipefail

log() { printf '%s [stamp-docker] %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
fail() { log "ERROR $1: $2"; exit 1; }

dry_run=0
if [[ "${1:-}" == --dry-run ]]; then dry_run=1; shift; fi
[[ $# -eq 3 ]] || fail USAGE "expected [--dry-run] <image-ref>@<digest> <in> <out>"
ref="$1"
input="$2"
output="$3"

# Tag and digest are both required: the tag names the release, the digest pins the bytes.
ref_pattern='^[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]+)?(/[a-z0-9]+([._-]+[a-z0-9]+)*)+:[A-Za-z0-9_][A-Za-z0-9._-]{0,127}@sha256:[a-f0-9]{64}$'
[[ "$ref" =~ $ref_pattern ]] || fail IMAGE_REF_INVALID "expected <registry>/<repository>:<tag>@sha256:<64 hex digits>"
[[ -f "$input" ]] || fail INPUT_MISSING "no installer at $input"
[[ ! "$input" -ef "$output" ]] || fail OUTPUT_IS_INPUT "the source installer must stay unstamped"
if [[ "$input" == *.ps1 ]]; then
  kind=powershell
  placeholder="\$DefaultImage = ''"
  stamped="\$DefaultImage = '$ref'"
else
  kind=bash
  placeholder='DEFAULT_IMAGE=""'
  stamped="DEFAULT_IMAGE=\"$ref\""
fi
[[ "$(grep -cxF -- "$placeholder" "$input" || true)" == 1 ]] \
  || fail PLACEHOLDER_MISSING "$input needs exactly one line: $placeholder"

if (( dry_run )); then
  log "DRY_RUN would write $output with default image $ref"
  exit 0
fi

temporary="$(mktemp "$output.XXXXXX")"
trap 'rm -f "$temporary"' EXIT
# The pattern above excludes quotes, backslashes and $, so the replaced line stays literal.
awk -v old="$placeholder" -v new="$stamped" '$0 == old { print new; next } { print }' "$input" > "$temporary"
grep -qxF -- "$stamped" "$temporary" || fail STAMP_FAILED "the default image was not written"
if [[ "$kind" == bash ]]; then
  bash -n "$temporary" || fail STAMP_FAILED "the stamped installer is not valid Bash"
  chmod 755 "$temporary"
else
  chmod 644 "$temporary"
fi
mv "$temporary" "$output"
log "OK output=$output image=$ref"
