#!/usr/bin/env bash
# Clean-room verification: fresh distro -> installer -> start -> health check -> update -> rollback.
#
# The script drives an ISOLATED Linux target (a container/VM/nspawn rootfs that
# you provide). It never touches the machine it runs on beyond starting and
# stopping that target. It never pulls images, never installs packages on the
# host and never uses the live Metis service names, ports or directories.
#
# Usage:
#   scripts/verify-clean-install.sh --dry-run                # plan + host tool report, runs nothing
#   scripts/verify-clean-install.sh --runner docker --image <local-image> [options]
#   scripts/verify-clean-install.sh --runner nspawn --rootfs <dir> [options]
#   scripts/verify-clean-install.sh --runner ssh --ssh-target user@host [options]
#
# Options:
#   --runner docker|nspawn|ssh   how to reach the clean target (default: auto-detect, else dry-run only)
#   --image NAME                 docker: image that ALREADY exists locally and boots systemd (no pull)
#   --rootfs DIR                 nspawn: prepared root filesystem directory (booted with -b)
#   --ssh-target USER@HOST       ssh: disposable VM that you control (needs passwordless sudo)
#   --installer FILE             installer to run in the target (default: install/linux.sh from this checkout)
#   --version TAG                release tag to install (default: latest stable, resolved by the installer)
#   --update-cmd CMD             command run INSIDE the target to update (default: unverified, step is SKIPPED)
#   --rollback-cmd CMD           command run INSIDE the target to roll back (default: SKIPPED)
#   --port N                     port inside the target (default 3199, never the production port)
#   --service-name NAME          service name inside the target (default metis-clean)
#   --timeout S                  health-check timeout in seconds (default 180)
#   --keep                       keep the target afterwards for inspection
#   --allow-privileged           required for --runner docker: systemd in Docker needs --privileged
#   --dry-run                    print the plan and the host tool report; execute nothing
#   -h|--help
#
# Exit codes: 0 all executed steps passed (SKIPPED steps are listed), 1 a step failed,
#             2 usage error, 3 no runnable target available (use --dry-run for the plan).
set -Eeuo pipefail

RUNNER=auto IMAGE="" ROOTFS="" SSH_TARGET="" INSTALLER="" VERSION=""
UPDATE_CMD="" ROLLBACK_CMD="" PORT=3199 SERVICE=metis-clean TIMEOUT=180
KEEP=0 ALLOW_PRIV=0 DRY=0

die() { printf 'verify-clean-install: %s\n' "$*" >&2; exit 2; }
log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
usage() { sed -n '2,/^set -Eeuo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'; }

while (($#)); do
  case "$1" in
    --runner) RUNNER="${2:?}"; shift 2 ;;
    --image) IMAGE="${2:?}"; shift 2 ;;
    --rootfs) ROOTFS="${2:?}"; shift 2 ;;
    --ssh-target) SSH_TARGET="${2:?}"; shift 2 ;;
    --installer) INSTALLER="${2:?}"; shift 2 ;;
    --version) VERSION="${2:?}"; shift 2 ;;
    --update-cmd) UPDATE_CMD="${2:?}"; shift 2 ;;
    --rollback-cmd) ROLLBACK_CMD="${2:?}"; shift 2 ;;
    --port) PORT="${2:?}"; shift 2 ;;
    --service-name) SERVICE="${2:?}"; shift 2 ;;
    --timeout) TIMEOUT="${2:?}"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    --allow-privileged) ALLOW_PRIV=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

[[ "$PORT" =~ ^[0-9]+$ ]] && ((PORT >= 1024 && PORT <= 65535)) || die "--port must be 1024-65535"
[[ "$TIMEOUT" =~ ^[0-9]+$ ]] || die "--timeout must be a number"
[[ "$SERVICE" =~ ^[A-Za-z0-9._-]+$ ]] || die "--service-name has invalid characters"
[[ -z "$VERSION" || "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$ ]] || die "--version must look like v1.2.3"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALLER="${INSTALLER:-$ROOT/install/linux.sh}"

have() { command -v "$1" >/dev/null 2>&1; }

# ---- host tool report (read-only) -----------------------------------------
report_tools() {
  log "Host tool report (read-only; nothing is installed or pulled):"
  local t
  for t in docker podman systemd-nspawn machinectl debootstrap qemu-system-x86_64 multipass lxc ssh curl bash; do
    if have "$t"; then printf '  present  %s\n' "$t"; else printf '  absent   %s\n' "$t"; fi
  done
  if have docker && docker info >/dev/null 2>&1; then
    printf '  docker daemon reachable; local images (first 10):\n'
    docker images --format '    {{.Repository}}:{{.Tag}}' 2>/dev/null | head -10
  fi
}

detect_runner() {
  [[ "$RUNNER" == auto ]] || return 0
  if [[ -n "$SSH_TARGET" ]]; then RUNNER=ssh
  elif [[ -n "$ROOTFS" ]] && have systemd-nspawn; then RUNNER=nspawn
  elif [[ -n "$IMAGE" ]] && have docker; then RUNNER=docker
  else RUNNER=none; fi
}

# ---- plan -------------------------------------------------------------------
STEPS=(preflight install start health sentinel update health-after-update rollback health-after-rollback data-intact)
print_plan() {
  cat <<EOF
Plan (service=$SERVICE port=$PORT installer=${INSTALLER#"$ROOT"/} version=${VERSION:-latest-stable}):
  1 preflight             uname -m, os-release, systemd is PID 1, curl + sha256sum + bubblewrap available or installable
  2 install               run the Linux installer non-interactively with isolated dir/data/port/service name
  3 start                 systemctl is-active $SERVICE (and ${SERVICE}-worker if present)
  4 health                GET http://127.0.0.1:$PORT/api/system/version until 200 (timeout ${TIMEOUT}s), record version
  5 sentinel              write a marker file into the data directory
  6 update                run --update-cmd inside the target (SKIPPED if not given: update CLI is unverified)
  7 health-after-update   same probe; version must change or stay explained
  8 rollback              run --rollback-cmd inside the target (SKIPPED if not given)
  9 health-after-rollback same probe; version must equal the pre-update version
 10 data-intact           sentinel file still present and unchanged
Evidence: one log line per step ("PASS|FAIL|SKIP step") plus the full output in the log directory.
EOF
}

# ---- target access ------------------------------------------------------------
LOGDIR="" CID="" TMPROOT=""
cleanup() {
  local rc=$?
  if ((KEEP == 0)); then
    case "$RUNNER" in
      docker) [[ -z "$CID" ]] || docker rm -f "$CID" >/dev/null 2>&1 || true ;;
      nspawn) [[ -z "$CID" ]] || machinectl terminate "$CID" >/dev/null 2>&1 || true ;;
    esac
  elif [[ -n "$CID" ]]; then log "Target kept: $RUNNER $CID"; fi
  [[ -z "$TMPROOT" ]] || rm -rf -- "$TMPROOT"
  exit "$rc"
}
trap cleanup EXIT

tgt() { # run a bash script (stdin) inside the target
  case "$RUNNER" in
    docker) docker exec -i "$CID" bash -s -- "$@" ;;
    nspawn) systemd-run --machine="$CID" --quiet --pipe --wait /bin/bash -s -- "$@" ;;
    ssh) ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$SSH_TARGET" sudo bash -s -- "$@" ;;
  esac
}
tgt_put() { # copy local file to target path
  case "$RUNNER" in
    docker) docker cp "$1" "$CID:$2" ;;
    nspawn) cp "$1" "$ROOTFS$2" ;;
    ssh) scp -o BatchMode=yes "$1" "$SSH_TARGET:$2" ;;
  esac
}

start_target() {
  case "$RUNNER" in
    docker)
      ((ALLOW_PRIV)) || die "--runner docker needs --allow-privileged (systemd in Docker requires a privileged container)"
      [[ -n "$IMAGE" ]] || die "--runner docker needs --image"
      docker image inspect "$IMAGE" >/dev/null 2>&1 || die "image '$IMAGE' is not present locally; this script never pulls"
      CID="metis-clean-$$"
      docker run -d --name "$CID" --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
        --tmpfs /run --tmpfs /tmp "$IMAGE" /sbin/init >/dev/null
      ;;
    nspawn)
      [[ -d "$ROOTFS" ]] || die "--rootfs must be an existing directory"
      CID="metis-clean-$$"
      systemd-run --unit="$CID" --quiet systemd-nspawn --quiet --boot --machine="$CID" -D "$ROOTFS"
      ;;
    ssh) [[ -n "$SSH_TARGET" ]] || die "--runner ssh needs --ssh-target" ;;
    *) return 3 ;;
  esac
  local i
  for i in $(seq 1 60); do
    if echo 'state=$(systemctl is-system-running 2>/dev/null || true); [ "$state" = running ] || [ "$state" = degraded ]' | tgt >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  log "Target did not reach a running systemd state within 60s"; return 1
}

# ---- steps --------------------------------------------------------------------
RESULTS=()
record() { RESULTS+=("$1 $2"); log "$1 $2${3:+ - $3}"; }
run_step() { # name, script-body (stdin of target)
  local name="$1" body="$2" out="$LOGDIR/$1.log"
  if printf '%s\n' "$body" | tgt "$PORT" "$SERVICE" "$TIMEOUT" >"$out" 2>&1; then record PASS "$name"; return 0; fi
  record FAIL "$name" "see $out"; tail -n 20 "$out" >&2 || true; return 1
}

PROBE='probe() { for i in $(seq 1 "$TIMEOUT"); do v=$(curl -fsS "http://127.0.0.1:$PORT/api/system/version" 2>/dev/null) && { printf "%s\n" "$v"; return 0; }; sleep 1; done; return 1; }'

run_all() {
  LOGDIR="$(mktemp -d "${TMPDIR:-/tmp}/metis-clean-verify.XXXXXX")"
  TMPROOT=""
  log "Logs: $LOGDIR"
  local pre='PORT=$1 SERVICE=$2 TIMEOUT=$3; set -eu'
  run_step preflight "$pre
uname -m; . /etc/os-release && echo \"\$PRETTY_NAME\"
[ \"\$(ps -p 1 -o comm=)\" = systemd ] || { echo 'systemd is not PID 1'; exit 1; }
command -v curl >/dev/null || { echo 'curl missing'; exit 1; }
command -v sha256sum >/dev/null || { echo 'sha256sum missing'; exit 1; }
[ -x /usr/bin/bwrap ] || echo 'bubblewrap missing (installer should provision it)'" || return 1

  tgt_put "$INSTALLER" /tmp/metis-linux-installer.sh
  local vflag=""; [[ -z "$VERSION" ]] || vflag="--version $VERSION"
  run_step install "$pre
/bin/bash /tmp/metis-linux-installer.sh --non-interactive --install-dir /opt/\$SERVICE --data-dir /var/lib/\$SERVICE --port \$PORT --service-name \$SERVICE $vflag" || return 1
  run_step start "$pre
systemctl is-active \"\$SERVICE.service\"" || return 1
  run_step health "$pre
$PROBE
probe | tee /tmp/metis-version-before.json" || return 1
  run_step sentinel "$pre
echo clean-room-sentinel > /var/lib/\$SERVICE/clean-room.sentinel; sha256sum /var/lib/\$SERVICE/clean-room.sentinel > /tmp/sentinel.sum" || return 1

  if [[ -n "$UPDATE_CMD" ]]; then
    run_step update "$pre
$UPDATE_CMD" || return 1
    run_step health-after-update "$pre
$PROBE
probe | tee /tmp/metis-version-after.json" || return 1
  else record SKIP update "no --update-cmd; update trigger is unverified"; fi

  if [[ -n "$ROLLBACK_CMD" ]]; then
    run_step rollback "$pre
$ROLLBACK_CMD" || return 1
    run_step health-after-rollback "$pre
$PROBE
probe >/tmp/metis-version-rb.json; cmp /tmp/metis-version-before.json /tmp/metis-version-rb.json" || return 1
  else record SKIP rollback "no --rollback-cmd; rollback trigger is unverified"; fi

  run_step data-intact "$pre
sha256sum -c /tmp/sentinel.sum" || return 1
}

# ---- main ---------------------------------------------------------------------
if ((DRY)); then
  report_tools
  detect_runner
  log "Runner selection: $RUNNER"
  [[ -f "$INSTALLER" ]] && log "Installer present: ${INSTALLER#"$ROOT"/}" || log "Installer NOT found: $INSTALLER"
  bash -n "$INSTALLER" 2>/dev/null && log "Installer syntax: ok (bash -n)" || log "Installer syntax: FAILED or unreadable"
  print_plan
  log "Dry run: nothing was executed."
  exit 0
fi

detect_runner
if [[ "$RUNNER" == none ]]; then
  report_tools
  printf 'No runnable target. Provide --runner docker --image <local systemd image> --allow-privileged,\n' >&2
  printf -- '--runner nspawn --rootfs <dir>, or --runner ssh --ssh-target <disposable VM>. See --dry-run.\n' >&2
  exit 3
fi
[[ -f "$INSTALLER" ]] || die "installer not found: $INSTALLER"
start_target || { rc=$?; ((rc == 3)) && exit 3; exit 1; }
if run_all; then rc=0; else rc=1; fi
printf '\nSummary:\n'; printf '  %s\n' "${RESULTS[@]}"
exit "$rc"
