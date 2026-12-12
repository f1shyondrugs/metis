#!/usr/bin/env bash
# Docker test matrix for install/linux.sh.
#
# Builds one small image per distro/variant, starts one throw-away container per
# (installer, case), runs the installer as an unprivileged user (or root) and
# judges the result against tests/installer-matrix/expected.json.
#
# No --privileged, no host ports, no docker.sock, no host mounts except one
# read-only scratch directory. Containers and images are named metis-matrix-*.
# See tests/installer-matrix/README.md.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MX="$ROOT/tests/installer-matrix"
EVAL=(python3 -I "$MX/evaluate.py")
PREFIX="metis-matrix"

usage() {
  cat <<'EOF'
Usage: scripts/test-installer-matrix.sh [options]

Selection:
  --all                    all distros (default when no --distro is given)
  --distro NAME            one distro (repeatable); see --list-distros
  --variant NAME           py | nopy | nobash (repeatable)
  --case NAME              one case, e.g. b-real-nosystemd (repeatable)
  --list                   print the planned (distro, variant, case) rows and exit
  --list-distros           print the distro names and exit

Installer under test:
  --installer [LABEL=]PATH installer script (repeatable). Labels "before" and
                           "after" are compared with the before/after columns
                           of expected.json. Default: install/linux.sh

Output and housekeeping:
  --results DIR            results directory (default: test-results/installer-matrix)
  --scratch DIR            scratch directory (created 0700; default: a fresh mktemp dir)
  --platform PLAT          docker platform for build and run, e.g. linux/arm64 (needs
                           QEMU/binfmt on the host; env: METIS_MATRIX_PLATFORM)
  --keep                   keep the containers of the last run for debugging
  --skip-build             reuse existing metis-matrix-* images
  --rmi                    afterwards remove the metis-matrix-* images built by this tool
  --api-fixture FILE       answer the release-metadata lookups from FILE instead of
                           fetching it once from the public GitHub API
                           (set GITHUB_TOKEN to avoid the anonymous rate limit)
  --no-fixture             never use a fixture (every case talks to the real API)
  -h, --help               this text

Exit code: 0 when every row matches its expectation, 1 on an unexpected result,
2 on usage or environment problems.
EOF
}

log() { printf '[matrix] %s\n' "$*" >&2; }
die() { printf '[matrix] ERROR: %s\n' "$*" >&2; exit 2; }

# One release lookup on the host. GITHUB_TOKEN (optional) lifts the shared
# 60 requests/h/IP limit. It goes to curl on stdin, so it never shows up in the
# process list, in logs or inside a container: only the JSON answer is shared.
fetch_auth="anonymous"
fetch_status="no repository slug"
fetch_release_metadata() {
  local slug="$1" out="$2" code="" rc=0 config=""
  if [[ -n "${GITHUB_TOKEN:-}" ]]; then
    fetch_auth="with GITHUB_TOKEN"
    config="header = \"Authorization: Bearer $GITHUB_TOKEN\""
  fi
  code="$(printf '%s\n' "$config" | curl --config - -sSL --max-time 30 --retry 2 \
    -H 'Accept: application/vnd.github+json' -o "$out" -w '%{http_code}' \
    "https://api.github.com/repos/$slug/releases/latest" 2>/dev/null)" || rc=$?
  fetch_status="HTTP ${code:-none}, curl exit $rc"
  [[ $rc -eq 0 && "$code" == 200 ]] && grep -q '"tag_name"' "$out"
}

SEL=()
INST_LABELS=()
INST_PATHS=()
RESULTS="$ROOT/test-results/installer-matrix"
SCRATCH_BASE=""
PLATFORM="${METIS_MATRIX_PLATFORM:-}"
KEEP=0
SKIP_BUILD=0
RMI=0
API_FIXTURE=""
NO_FIXTURE=0
LIST=0
LIST_DISTROS=0

sanitize_label() { printf '%s' "$1" | tr -c 'A-Za-z0-9_-' '_'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --all) shift ;;
    --distro) [[ $# -ge 2 ]] || die "--distro needs a value"; SEL+=(--distro "$2"); shift 2 ;;
    --variant) [[ $# -ge 2 ]] || die "--variant needs a value"; SEL+=(--variant "$2"); shift 2 ;;
    --case) [[ $# -ge 2 ]] || die "--case needs a value"; SEL+=(--case "$2"); shift 2 ;;
    --installer)
      [[ $# -ge 2 ]] || die "--installer needs a value"
      spec="$2"
      if [[ "$spec" == *=* && "${spec%%=*}" != */* ]]; then
        lbl="$(sanitize_label "${spec%%=*}")"; pth="${spec#*=}"
      else
        lbl="installer"; pth="$spec"
      fi
      [[ -f "$pth" ]] || die "installer not found: $pth"
      INST_LABELS+=("$lbl"); INST_PATHS+=("$(cd "$(dirname "$pth")" && pwd)/$(basename "$pth")")
      shift 2 ;;
    --results) [[ $# -ge 2 ]] || die "--results needs a value"; RESULTS="$2"; shift 2 ;;
    --scratch) [[ $# -ge 2 ]] || die "--scratch needs a value"; SCRATCH_BASE="$2"; shift 2 ;;
    --platform) [[ $# -ge 2 ]] || die "--platform needs a value"; PLATFORM="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --rmi) RMI=1; shift ;;
    --api-fixture) [[ $# -ge 2 ]] || die "--api-fixture needs a value"; API_FIXTURE="$2"; shift 2 ;;
    --no-fixture) NO_FIXTURE=1; shift ;;
    --list) LIST=1; shift ;;
    --list-distros) LIST_DISTROS=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
done

command -v python3 >/dev/null 2>&1 || die "python3 is required on the host"

if [[ $LIST_DISTROS -eq 1 ]]; then
  "${EVAL[@]}" build-plan | cut -f1 | sort -u
  exit 0
fi
if [[ $LIST -eq 1 ]]; then
  "${EVAL[@]}" plan --label "${INST_LABELS[0]:-installer}" "${SEL[@]}"
  exit 0
fi

if [[ ${#INST_LABELS[@]} -eq 0 ]]; then
  [[ -f "$ROOT/install/linux.sh" ]] || die "install/linux.sh not found"
  INST_LABELS=(installer)
  INST_PATHS=("$ROOT/install/linux.sh")
fi
# labels must be unique
if [[ "$(printf '%s\n' "${INST_LABELS[@]}" | sort | uniq -d | wc -l)" -ne 0 ]]; then
  die "duplicate installer labels"
fi

command -v docker >/dev/null 2>&1 || die "docker is required"
docker info >/dev/null 2>&1 || die "cannot talk to the Docker daemon"

RUNID="$$-$(date +%s)"
CONTAINERS=()
OWN_TMP=""
RUNDIR=""
CNT=0

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  if [[ $KEEP -eq 1 ]]; then
    if [[ ${#CONTAINERS[@]} -gt 0 ]]; then
      log "kept containers (remove with: docker rm -f <name>): ${CONTAINERS[*]}"
    fi
  else
    local c
    for c in "${CONTAINERS[@]:-}"; do
      [[ -n "$c" ]] && docker rm -f "$c" >/dev/null 2>&1 || true
    done
  fi
  if [[ $KEEP -eq 0 ]]; then
    [[ -n "$RUNDIR" && -d "$RUNDIR" ]] && rm -rf -- "$RUNDIR"
    [[ -n "$OWN_TMP" && -d "$OWN_TMP" ]] && rm -rf -- "$OWN_TMP"
  else
    [[ -n "$RUNDIR" ]] && log "kept scratch: $RUNDIR"
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM

# ---- scratch (the only host directory that reaches a container, read-only) ----
if [[ -z "$SCRATCH_BASE" ]]; then
  OWN_TMP="$(mktemp -d "${TMPDIR:-/tmp}/${PREFIX}.XXXXXX")"
  SCRATCH_BASE="$OWN_TMP"
fi
mkdir -p "$SCRATCH_BASE"
chmod 0700 "$SCRATCH_BASE"
RUNDIR="$SCRATCH_BASE/run-$$"
mkdir -p "$RUNDIR"
chmod 0755 "$RUNDIR"
for i in "${!INST_LABELS[@]}"; do
  cp "${INST_PATHS[$i]}" "$RUNDIR/${INST_LABELS[$i]}.sh"
  chmod 0644 "$RUNDIR/${INST_LABELS[$i]}.sh"
done
cp "$MX/curl-shim.sh" "$RUNDIR/curl-shim.sh"
chmod 0755 "$RUNDIR/curl-shim.sh"

# ---- release-metadata fixture: one real API call instead of one per case ----
if [[ $NO_FIXTURE -eq 0 ]]; then
  if [[ -n "$API_FIXTURE" ]]; then
    [[ -f "$API_FIXTURE" ]] || die "fixture not found: $API_FIXTURE"
    cp "$API_FIXTURE" "$RUNDIR/api-release.json"
  else
    # the repository slug comes from the installer itself, never from this test
    slug="$(sed -n 's|^UPSTREAM_REPO_URL="https://github.com/\(.*\)\.git"|\1|p' "${INST_PATHS[0]}" | head -n1)"
    if [[ -n "$slug" ]] && fetch_release_metadata "$slug" "$RUNDIR/api-release.json"; then
      log "release metadata fetched once ($fetch_auth); cases with api=fixture reuse it"
    else
      rm -f "$RUNDIR/api-release.json"
      log "WARNING: could not fetch the release metadata ($fetch_auth, $fetch_status, $(date -u +%Y-%m-%dT%H:%M:%SZ)); cases fall back to the real API (60 requests/h/IP limit, results may be rate-limit artifacts)"
    fi
  fi
  [[ -f "$RUNDIR/api-release.json" ]] && chmod 0644 "$RUNDIR/api-release.json"
fi
if [[ -f "$RUNDIR/api-release.json" ]]; then HAVE_FIXTURE=1; else HAVE_FIXTURE=0; fi

# ---- images ----
mkdir -p "$RESULTS/_build"
BUILT_IMAGES=()
build_images() {
  local distro variant image family bargs may_fail tag base ba
  while IFS=$'\t' read -r distro variant image family bargs may_fail; do
    [[ -n "$distro" ]] || continue
    tag="$PREFIX-$distro-$variant"
    base="$RESULTS/_build/$distro/$variant"
    mkdir -p "$base"
    rm -f "$base/status" "$base/reason"
    if [[ $SKIP_BUILD -eq 1 ]] && docker image inspect "$tag" >/dev/null 2>&1; then
      echo ok > "$base/status"
      continue
    fi
    ba=()
    for kv in $bargs; do ba+=(--build-arg "$kv"); done
    log "build $tag ($image)"
    pf=()
    [[ -n "$PLATFORM" ]] && pf=(--platform "$PLATFORM")
    if docker build "${pf[@]}" --label "$PREFIX=1" -f "$MX/Dockerfile.$family" --build-arg "BASE_IMAGE=$image" \
        "${ba[@]}" -t "$tag" "$MX" > "$base/build.log" 2>&1 < /dev/null; then
      echo ok > "$base/status"
      BUILT_IMAGES+=("$tag")
    elif [[ "$may_fail" != "-" ]]; then
      echo skipped > "$base/status"
      printf '%s\n' "$may_fail" > "$base/reason"
      log "  not buildable (expected): $may_fail"
    else
      echo failed > "$base/status"
      log "  BUILD FAILED, see $base/build.log"
    fi
  done < <("${EVAL[@]}" build-plan "${SEL[@]}")
}

# ---- one case ----
run_case() {
  local label="$1" distro="$2" variant="$3" case_id="$4" user="$5" mode="$6" net="$7" tmpfs="$8" api="$9"
  local unset_user="${10}" listener="${11}" args="${12}" tmo="${13}"
  local tag="$PREFIX-$distro-$variant" dir="$RESULTS/$label/$distro/$variant/$case_id"
  local cname eu home started rc=0 listener_ok="-"
  CNT=$((CNT + 1))
  cname="$PREFIX-$RUNID-$CNT"
  mkdir -p "$dir"
  rm -f "$dir"/*

  local opts=(--memory 4g --cpus 2 --label "$PREFIX=1")
  [[ -n "$PLATFORM" ]] && opts+=(--platform "$PLATFORM")
  [[ "$net" == none ]] && opts+=(--network none)
  [[ "$tmpfs" != "-" ]] && opts+=(--tmpfs "$tmpfs")
  CONTAINERS+=("$cname")
  docker run -d --name "$cname" "${opts[@]}" -v "$RUNDIR:/matrix:ro" "$tag" sleep 3600 > /dev/null < /dev/null

  # setup: only what a case explicitly asks for
  if [[ "$mode" == shim ]]; then
    docker exec -u root "$cname" sh -c 'mkdir -p /run/systemd/system && printf "#!/bin/sh\nexit 1\n" > /usr/local/bin/systemctl && chmod 755 /usr/local/bin/systemctl' < /dev/null
  fi
  if [[ "$api" == fixture && $HAVE_FIXTURE -eq 1 ]]; then
    docker exec -u root "$cname" sh -c 'cp /matrix/curl-shim.sh /usr/local/bin/curl && chmod 755 /usr/local/bin/curl' < /dev/null
  fi
  if [[ "$listener" != "-" ]]; then
    docker exec -d -u tester "$cname" python3 -m http.server "$listener" --bind 127.0.0.1 < /dev/null
    sleep 1
    if docker exec -u tester "$cname" bash -c ": >/dev/tcp/127.0.0.1/$listener" < /dev/null >/dev/null 2>&1; then
      listener_ok=yes
    else
      listener_ok=no
    fi
  fi
  docker diff "$cname" | LC_ALL=C sort > "$dir/diff0.txt"

  if [[ "$user" == root ]]; then eu=root; home=/root; else eu=tester; home=/home/tester; fi
  local envs=(-e "HOME=$home" -e "LOGNAME=$eu")
  local pre=()
  if [[ "$unset_user" == 1 ]]; then pre=(env -u USER); else envs+=(-e "USER=$eu"); fi
  local argv=()
  if [[ "$args" != "-" ]]; then read -r -a argv <<< "$args"; fi

  started=$SECONDS
  timeout -k 10 "$tmo" docker exec "${envs[@]}" -u "$eu" -w "$home" "$cname" "${pre[@]}" \
    sh -c 'bash "/matrix/$0.sh" "$@"' "$label" "${argv[@]}" > "$dir/out.txt" 2>&1 < /dev/null || rc=$?
  printf '%s\n' "$rc" > "$dir/rc"

  docker diff "$cname" 2>/dev/null | LC_ALL=C sort > "$dir/diff1.txt" || true
  docker exec -u root "$cname" sh -c '
    for p in /home/tester/metis-ai /root/metis-ai /home/tester/small/metis-ai /opt/metis-ai; do
      if [ -e "$p" ]; then echo "EXISTS $p entries=$(ls -A "$p" 2>/dev/null | wc -l)"; else echo "ABSENT $p"; fi
    done
    . /etc/os-release 2>/dev/null || true
    echo "os_id=${ID:-?} version_id=${VERSION_ID:-?}"
    echo "arch=$(uname -m)"
    for c in python3 bwrap systemctl ss bash; do
      if command -v "$c" >/dev/null 2>&1; then echo "have $c=$(command -v $c)"; else echo "have $c=no"; fi
    done' < /dev/null > "$dir/post.txt" 2>&1 || true
  {
    echo "label=$label"
    echo "distro=$distro"
    echo "variant=$variant"
    echo "case=$case_id"
    echo "user=$user"
    echo "mode=$mode"
    echo "network=$net"
    echo "api=$api$([[ "$api" == fixture && $HAVE_FIXTURE -eq 0 ]] && echo '(fallback:real)')"
    echo "listener_ok=$listener_ok"
    echo "duration=$((SECONDS - started))"
    echo "container=$cname"
  } > "$dir/meta.txt"

  if [[ $KEEP -eq 0 ]]; then
    docker rm -f "$cname" > /dev/null 2>&1 || true
    local k kept=()
    for k in "${CONTAINERS[@]}"; do [[ "$k" != "$cname" ]] && kept+=("$k"); done
    CONTAINERS=("${kept[@]:-}")
  fi
  printf '  %-10s %-13s %-6s %-20s rc=%s\n' "$label" "$distro" "$variant" "$case_id" "$rc"
}

# ---- static case f-static: no unguarded $USER in the installer ----
static_case() {
  local label="$1" path="$2" dir="$RESULTS/$label/_static/-/f-static" hits
  mkdir -p "$dir"
  hits="$(grep -nE '\$USER|\$\{USER[^:]|\$\{USER\}' "$path" | grep -vE '^[0-9]+:[[:space:]]*#' | grep -vE '\$\{USER:[-=]' || true)"
  if [[ -n "$hits" ]]; then
    printf 'unguarded $USER (set -u) at:\n%s\n' "$hits" > "$dir/out.txt"
    echo 1 > "$dir/rc"
  else
    echo 'no unguarded $USER found' > "$dir/out.txt"
    echo 0 > "$dir/rc"
  fi
  printf 'label=%s\ndistro=_static\nvariant=-\ncase=f-static\nmode=static\nduration=0\n' "$label" > "$dir/meta.txt"
  printf '  %-10s %-13s %-6s %-20s rc=%s (static)\n' "$label" "_static" "-" "f-static" "$(cat "$dir/rc")"
}

want_case() {
  local want=0 seen=0 i
  for ((i = 0; i < ${#SEL[@]}; i += 2)); do
    if [[ "${SEL[$i]}" == --case ]]; then seen=1; [[ "${SEL[$((i + 1))]}" == "$1" ]] && want=1; fi
  done
  [[ $seen -eq 0 || $want -eq 1 ]]
}

# ---- main ----
for l in "${INST_LABELS[@]}"; do
  [[ -n "$l" ]] && rm -rf -- "${RESULTS:?}/$l"
done
mkdir -p "$RESULTS"

[[ $SKIP_BUILD -eq 0 ]] && log "building images (first run pulls the base images)"
build_images

for i in "${!INST_LABELS[@]}"; do
  label="${INST_LABELS[$i]}"
  log "running installer '$label' (${INST_PATHS[$i]})"
  while IFS=$'\t' read -r distro variant case_id user mode net tmpfs api unset_user listener args tmo; do
    [[ -n "$distro" ]] || continue
    st="$(cat "$RESULTS/_build/$distro/$variant/status" 2>/dev/null || echo missing)"
    [[ "$st" == ok ]] || continue
    run_case "$label" "$distro" "$variant" "$case_id" "$user" "$mode" "$net" "$tmpfs" "$api" "$unset_user" "$listener" "$args" "$tmo"
  done < <("${EVAL[@]}" plan --label "$label" "${SEL[@]}")
  if want_case f-static; then static_case "$label" "${INST_PATHS[$i]}"; fi
done

if [[ $RMI -eq 1 ]]; then
  for t in "${BUILT_IMAGES[@]:-}"; do
    [[ "$t" == "$PREFIX"-* ]] && docker rmi "$t" > /dev/null 2>&1 || true
  done
fi

rargs=()
for l in "${INST_LABELS[@]}"; do rargs+=(--label "$l"); done
set +e
"${EVAL[@]}" report --results "$RESULTS" "${rargs[@]}" "${SEL[@]}"
rc=$?
set -e
log "results: $RESULTS (summary.md, results.json, junit.xml)"
exit "$rc"
