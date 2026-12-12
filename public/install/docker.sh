#!/usr/bin/env bash
# Install or update Metis as a single container with Docker Compose.
# Runs on Linux and on macOS with Docker Desktop, so it keeps to Bash 3.2 and
# to options that both GNU and BSD tools understand.
# Docker and the Compose plugin must already be installed; this script installs
# nothing on the host. Secrets are created inside the data volume by the
# container. Running it again pulls the image and recreates the container; the
# data volume and existing settings are kept.
set -euo pipefail

# The release workflow replaces this line with the published image reference.
DEFAULT_IMAGE=""

# Sizes used by the disk check, in MiB (unpacked image, twice, plus reserve).
image_size_mib=3000
disk_reserve_mib=2000

image="${METIS_IMAGE:-}"
install_dir=""
port="${METIS_PORT:-}"
bind="${METIS_BIND:-}"
dry_run=0
non_interactive=0
no_token_print=0
timeout_seconds="${METIS_INSTALL_TIMEOUT_SECONDS:-420}"

changed=0
log_file=""

timestamp() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# Never pass secret values into note or fail.
note() {
  local line
  line="$(timestamp) [metis-docker-install] $1 ${*:2}"
  printf '%s\n' "$line"
  [[ -z "$log_file" ]] || printf '%s\n' "$line" >>"$log_file"
}

fail() {
  local code="$1" line
  shift
  line="$(timestamp) [metis-docker-install] $code: $*"
  printf 'Error: %s\n' "$line" >&2
  if (( changed )); then
    printf 'Files in %s may have changed. The data volume was not removed.\n' "$install_dir" >&2
  else
    printf 'Nothing was changed.\n' >&2
  fi
  [[ -z "$log_file" ]] || printf '%s\n' "$line" >>"$log_file"
  exit 1
}

usage() {
  cat <<'EOF'
Usage: docker.sh --image <ref> [options]

Installs or updates Metis as one container. Docker and the Docker Compose plugin
must already be installed and usable by this account.

  --image <ref>       Container image (or set METIS_IMAGE). Required unless this
                      copy of the script was published with a default image.
  --dir <path>        Directory for compose.yaml and .env (default: $HOME/metis-docker)
  --port <port>       Host port (default: 3100)
  --bind <address>    Host address (default: 127.0.0.1). Any other address makes
                      Metis reachable from the network.
  --dry-run           Show what would happen; change nothing
  --non-interactive   No terminal interaction
  --no-token-print    Never print the first-setup token; only show the command to read it
  -h, --help          Show this help

Environment: METIS_IMAGE, METIS_PORT, METIS_BIND,
METIS_INSTALL_TIMEOUT_SECONDS (default 420),
COMPOSE_PROJECT_NAME (default: metis)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --image) [[ $# -ge 2 ]] || fail USAGE "--image requires a value"; image="$2"; shift 2 ;;
    --dir) [[ $# -ge 2 ]] || fail USAGE "--dir requires a value"; install_dir="$2"; shift 2 ;;
    --port) [[ $# -ge 2 ]] || fail USAGE "--port requires a value"; port="$2"; shift 2 ;;
    --bind) [[ $# -ge 2 ]] || fail USAGE "--bind requires a value"; bind="$2"; shift 2 ;;
    --dry-run) dry_run=1; shift ;;
    --non-interactive) non_interactive=1; shift ;;
    --no-token-print) no_token_print=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail USAGE "Unknown option: $1 (use --help for usage)" ;;
  esac
done

if [[ -z "$install_dir" ]]; then
  [[ -n "${HOME:-}" ]] || fail USAGE "HOME is not set; pass --dir"
  install_dir="$HOME/metis-docker"
fi
[[ "$install_dir" == /* ]] || install_dir="$PWD/$install_dir"
env_file="$install_dir/.env"
compose_file="$install_dir/compose.yaml"

# Value of KEY=value in the existing .env; empty when absent. .env is never sourced.
saved() {
  [[ -f "$env_file" ]] || return 0
  sed -n "s/^$1=//p" "$env_file" | tail -n 1
}

# Precedence: option or environment, then a saved image the user chose, then the
# release default (so a newer installer updates a default install), then .env.
image_source=custom
if [[ -z "$image" ]]; then
  saved_image="$(saved METIS_IMAGE)"
  if [[ -n "$saved_image" && ( -z "$DEFAULT_IMAGE" || "$(saved METIS_IMAGE_SOURCE)" != release ) ]]; then
    image="$saved_image"
  else
    image="$DEFAULT_IMAGE"
    image_source=release
  fi
fi
saved_port="$(saved METIS_PORT)"
[[ -n "$port" ]] || port="${saved_port:-3100}"
[[ -n "$bind" ]] || bind="$(saved METIS_BIND)"
bind="${bind:-127.0.0.1}"

[[ -n "$image" ]] || fail IMAGE_REQUIRED "No container image is configured. Pass --image <ref> or set METIS_IMAGE."
[[ "$image" =~ ^[A-Za-z0-9][A-Za-z0-9._/:@-]*$ ]] || fail USAGE "Invalid image reference"
[[ "$port" =~ ^[0-9]{1,5}$ ]] && (( 10#$port >= 1 && 10#$port <= 65535 )) || fail USAGE "Invalid port: $port"
[[ "$bind" =~ ^[0-9.]+$ || "$bind" =~ ^\[[0-9A-Fa-f:.]+\]$ ]] || fail USAGE "Invalid bind address: $bind (IPv4, or IPv6 in brackets)"
[[ "$timeout_seconds" =~ ^[0-9]+$ ]] || fail USAGE "METIS_INSTALL_TIMEOUT_SECONDS must be a number"

# ---------------------------------------------------------------- checks
command -v docker >/dev/null 2>&1 \
  || fail DOCKER_MISSING "Docker is not installed. Install Docker Engine or Docker Desktop (https://docs.docker.com/engine/install/), then run this again."
compose_version="$(docker compose version --short 2>/dev/null)" \
  || fail COMPOSE_MISSING "The Docker Compose plugin is missing. Install the docker-compose-plugin package (https://docs.docker.com/compose/install/); 'docker compose version' must work."
if ! daemon="$(docker version --format '{{.Server.Version}}' 2>&1)"; then
  fail DOCKER_UNAVAILABLE "The Docker daemon is not reachable: $(printf '%s' "$daemon" | tail -n 1 | cut -c1-200). Start Docker, or run as an account that may use it."
fi

os="$(uname -s)"
printf 'Detected: docker=%s; compose=%s; os=%s; arch=%s; dir=%s; port=%s (%s)\n' \
  "${daemon//[^A-Za-z0-9._+-]/}" "${compose_version//[^A-Za-z0-9._+-]/}" "$os" "$(uname -m)" \
  "$install_dir" "$port" "$(timestamp)"

compose() {
  (
    unset METIS_IMAGE METIS_PORT METIS_BIND
    docker compose --project-directory "$install_dir" --env-file "$env_file" -f "$compose_file" "$@"
  )
}

existing=""
if [[ -f "$compose_file" && -f "$env_file" ]]; then
  existing="$(compose ps -q metis 2>/dev/null || true)"
fi

port_busy() {
  local host="$1"
  [[ "$host" != "0.0.0.0" && "$host" != "[::]" ]] || host="127.0.0.1"
  host="${host#[}"
  host="${host%]}"
  # ss exists on Linux only; elsewhere a connection attempt shows a listener.
  if [[ "$os" == Linux ]] && command -v ss >/dev/null 2>&1; then
    ss -Hltn "sport = :$port" 2>/dev/null | grep -q .
    return
  fi
  (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null
}

# The port of our own running container counts as free on an update.
if [[ -z "$existing" || "$port" != "$saved_port" ]] && port_busy "$bind"; then
  fail PORT_IN_USE "Port $port is already in use on this host. Choose another one with --port."
fi

if ! docker image inspect "$image" >/dev/null 2>&1; then
  if [[ "$os" == Darwin ]]; then
    # Docker Desktop for Mac keeps its disk image below the home directory.
    disk_dir="${HOME:-/}"
  else
    disk_dir="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
    # Docker Desktop keeps its data in a VM, so that path may not exist here.
    while [[ -n "$disk_dir" && "$disk_dir" != / && ! -d "$disk_dir" ]]; do disk_dir="${disk_dir%/*}"; done
  fi
  need_mib=$(( image_size_mib * 2 + disk_reserve_mib ))
  # -P -k is the form GNU and BSD df agree on; convert KiB to MiB.
  free_mib="$(df -Pk "${disk_dir:-/}" 2>/dev/null | awk 'NR == 2 { printf "%d", $4 / 1024 }')"
  if [[ "$free_mib" =~ ^[0-9]+$ ]] && (( free_mib < need_mib )); then
    fail LOW_DISK "${free_mib} MiB free in ${disk_dir:-/}, about ${need_mib} MiB are needed. Free some space and run this again."
  fi
fi

if (( dry_run )); then
  cat <<EOF
Plan (dry run, nothing is changed):
  1. Write $compose_file and $env_file (METIS_IMAGE=$image, METIS_PORT=$port, bind $bind)
  2. Pull $image
  3. docker compose up -d, then wait until the container is healthy
  4. Open http://$([[ "$bind" == "0.0.0.0" || "$bind" == "[::]" ]] && printf '127.0.0.1' || printf '%s' "$bind"):$port
EOF
  exit 0
fi

# ---------------------------------------------------------------- files
write_compose() {
  cat <<'METIS_COMPOSE_EOF'
# Metis as one container: app, worker and MCP gateway behind a small supervisor.
# Settings come from .env next to this file (see .env.example). The secrets the
# server needs are created inside the data volume on first start.
name: metis

services:
  metis:
    image: ${METIS_IMAGE:?set METIS_IMAGE}
    restart: unless-stopped
    ports:
      # Loopback only. LAN access needs an explicit METIS_BIND.
      - "${METIS_BIND:-127.0.0.1}:${METIS_PORT:-3100}:3100"
    environment:
      AI_CHAT_PUBLIC_URL: ${METIS_PUBLIC_URL:-}
      METIS_STARTUP_TIMEOUT_SECONDS: ${METIS_STARTUP_TIMEOUT_SECONDS:-300}
    volumes:
      - metis-data:/data
    read_only: true
    tmpfs:
      - /tmp:mode=1777
      - /run:mode=0755,uid=10001,gid=10001
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    mem_limit: ${METIS_MEMORY_LIMIT:-4g}
    # 0 means no CPU limit.
    cpus: ${METIS_CPU_LIMIT:-0}
    stop_grace_period: 30s
    healthcheck:
      test: ["CMD", "node", "/opt/metis-docker/healthcheck.mjs"]
      interval: 15s
      timeout: 10s
      start_period: 180s
      retries: 3

volumes:
  metis-data:
METIS_COMPOSE_EOF
}

set_env() {
  local next="$env_file.next"
  [[ -f "$env_file" ]] || : >"$env_file"
  # Replace in place so added settings keep their position and a last line without newline stays intact.
  METIS_KEY="$1" METIS_VALUE="$2" awk '
    BEGIN { prefix = ENVIRON["METIS_KEY"] "="; line = prefix ENVIRON["METIS_VALUE"] }
    index($0, prefix) == 1 { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }' "$env_file" >"$next"
  mv "$next" "$env_file"
}

mkdir -p "$install_dir" 2>/dev/null || fail DIR_NOT_WRITABLE "Cannot create $install_dir. Choose another directory with --dir."
[[ -w "$install_dir" ]] || fail DIR_NOT_WRITABLE "$install_dir is not writable. Choose another directory with --dir."
if [[ -f "$compose_file" ]] && ! grep -q '^name: metis$' "$compose_file"; then
  fail DIR_IN_USE "$compose_file belongs to something else. Choose another directory with --dir."
fi

umask 077
changed=1
log_file="$install_dir/install.log"
: >>"$log_file" || fail DIR_NOT_WRITABLE "Cannot write $log_file"
note START "image=$image port=$port bind=$bind update=$([[ -n "$existing" ]] && echo yes || echo no)"

if [[ -f "$compose_file" ]] && ! write_compose | cmp -s - "$compose_file"; then
  cp "$compose_file" "$compose_file.previous"
  note COMPOSE_REPLACED "the previous file is kept as $compose_file.previous"
fi
write_compose >"$compose_file"
set_env METIS_IMAGE "$image"
set_env METIS_IMAGE_SOURCE "$image_source"
# Kept so later runs and 'docker compose' in this directory use the same project and volume.
[[ -z "${COMPOSE_PROJECT_NAME:-}" ]] || set_env COMPOSE_PROJECT_NAME "$COMPOSE_PROJECT_NAME"
set_env METIS_PORT "$port"
# Only an explicit, non-default bind address is stored.
if [[ "$bind" != 127.0.0.1 || -n "$(saved METIS_BIND)" ]]; then
  set_env METIS_BIND "$bind"
fi
[[ "$bind" == 127.0.0.1 || "$bind" == "[::1]" ]] \
  || note NETWORK_ACCESS "Metis listens on $bind and is reachable from the network over plain HTTP; put TLS in front of it."

# ---------------------------------------------------------------- image and start
note PULL "downloading $image"
if ! compose pull metis; then
  if docker image inspect "$image" >/dev/null 2>&1; then
    note PULL_SKIPPED "pull failed, using the image that is already on this host"
  else
    fail IMAGE_PULL_FAILED "Could not download $image. Check the reference, the network and 'docker login'."
  fi
fi

redact() {
  sed -E -e 's/((TOKEN|SECRET|KEY|PASSWORD|CREDENTIAL)[A-Z_]*[=:] *)[^ ]+/\1[redacted]/g' \
    -e 's/[A-Za-z0-9_+=-]{32,}/[redacted]/g'
}

diagnose() {
  printf '%s\n' '--- docker compose ps ---' >&2
  compose ps -a 2>&1 | redact >&2 || true
  printf '%s\n' '--- last log lines ---' >&2
  compose logs --no-color --tail 25 metis 2>&1 | redact | cut -c1-300 >&2 || true
}

note STARTING "docker compose up -d"
if ! compose up -d metis; then
  diagnose
  fail UNHEALTHY "docker compose up failed, see the output above"
fi
container="$(compose ps -q metis 2>/dev/null || true)"
[[ -n "$container" ]] || { diagnose; fail UNHEALTHY "Compose did not report a container"; }

started=$SECONDS
reported=0
while :; do
  state="$(docker inspect --format '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container" 2>/dev/null || echo missing/)"
  [[ "$state" != running/healthy ]] || break
  elapsed=$(( SECONDS - started ))
  case "$state" in
    exited/*|dead/*|missing/*|restarting/*|*/unhealthy)
      diagnose
      fail UNHEALTHY "container state is $state after ${elapsed}s, see the output above"
      ;;
  esac
  if (( elapsed >= timeout_seconds )); then
    diagnose
    fail UNHEALTHY "not healthy after ${elapsed}s (state $state), see the output above"
  fi
  if (( elapsed - reported >= 15 )); then
    reported=$elapsed
    note WAITING "container is $state; the server is still starting (${elapsed}s)"
  fi
  sleep 2
done
note HEALTHY "after $(( SECONDS - started ))s"

# ---------------------------------------------------------------- next steps
host="$bind"
[[ "$host" != "0.0.0.0" && "$host" != "[::]" ]] || host="127.0.0.1"
printf '\nMetis is running: http://%s:%s\n' "$host" "$port"
token_command="$(printf 'cd %q && docker compose exec metis metis-setup-token' "$install_dir")"
printf 'First start: open the address, enter the setup token and create the first account.\n'
printf 'Show the token with:\n  %s\n' "$token_command"

# Same rules as install/linux.sh: the value only ever goes to /dev/tty.
mode="command-only"
if (( non_interactive || no_token_print )) || [[ -n "${CI:-}" ]] || [[ ! -t 1 || ! -t 2 ]]; then
  printf 'The token is not printed here; do not publish it or copy it into logs.\n'
else
  token="$(compose exec -T metis metis-setup-token 2>/dev/null </dev/null || true)"
  if [[ -n "$token" ]] && { printf 'Setup token (one-time, shown on this terminal only, not written to logs): %s\n' "$token" >/dev/tty; } 2>/dev/null; then
    mode="tty"
  else
    printf 'No setup token was read (it is removed once the first account exists).\n'
  fi
  token=""
fi
note SETUP_TOKEN "Setup token hint shown (mode=$mode)"
printf 'Update later: run this installer again. Settings are in %s\n' "$env_file"
