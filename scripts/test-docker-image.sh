#!/usr/bin/env bash
# Local smoke test for the Docker image and compose.yaml.
#
#   METIS_RUN_DOCKER_TESTS=1 scripts/test-docker-image.sh [metis-server-<tag>-linux-<arch>.tar.gz]
#
# Without a package argument one is built from the committed HEAD (about 20 min,
# needs Node 22 and pnpm on PATH). Only Docker objects of the compose projects
# "metis-docker-smoke" and "metis-docker-smoke-installer" are created, and they
# are removed again at the end. The second project is install/docker.sh running
# against the image built here.
#
#   METIS_DOCKER_TEST_DIR   scratch directory (default: a new temporary one)
#   METIS_BUILD_WRAPPER     command that runs the package build string (default: bash -c)
#   METIS_DOCKER_TEST_KEEP  set to 1 to leave containers, volume and image for debugging
set -uo pipefail

[[ ${METIS_RUN_DOCKER_TESTS:-} == 1 ]] || {
  echo "Refusing to run: set METIS_RUN_DOCKER_TESTS=1 (this builds an image and starts containers)." >&2
  exit 2
}

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PROJECT=metis-docker-smoke
IMAGE=metis-docker-smoke:local
PACKAGE=${1:-}

log() { printf '%s [docker-smoke] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "${*:2}"; }

CHECKS=(image-build checksum-reject healthy version-api index-200 setup-token account
  restart-persistence worker-crash-restart main-kill-restart uid-10001 read-only
  isolation mcp-loopback no-secrets-in-logs no-erofs graceful-stop installer)
INSTALLER_PROJECT=$PROJECT-installer
declare -A RESULT DETAIL
ok() { RESULT[$1]=OK; DETAIL[$1]=${*:2}; log CHECK_OK "$1 ${*:2}"; }
fail() { RESULT[$1]=FAIL; DETAIL[$1]=${*:2}; log CHECK_FAILED "$1 ${*:2}"; }

for tool in docker curl node git tar sha256sum; do
  command -v "$tool" >/dev/null || { log MISSING_TOOL "$tool"; exit 2; }
done
docker compose version >/dev/null 2>&1 || { log MISSING_TOOL "docker compose"; exit 2; }

# Never touch objects that were there before this run.
for project in "$PROJECT" "$INSTALLER_PROJECT"; do
  label="label=com.docker.compose.project=$project"
  if [[ -n $(docker ps -aq --filter "$label")$(docker volume ls -q --filter "$label")$(docker network ls -q --filter "$label") ]]; then
    log LEFTOVERS "objects of project $project already exist; remove them first"
    exit 2
  fi
done
if docker image inspect "$IMAGE" >/dev/null 2>&1; then
  log LEFTOVERS "image $IMAGE already exists; remove it first"
  exit 2
fi

if [[ -n ${METIS_DOCKER_TEST_DIR:-} ]]; then
  mkdir -p "$METIS_DOCKER_TEST_DIR" || exit 2
  BASE=$(cd "$METIS_DOCKER_TEST_DIR" && pwd)
else
  BASE=$(mktemp -d -t metis-docker-test.XXXXXX) || exit 2
fi
WORK=$(mktemp -d "$BASE/run.XXXXXX") || exit 2
chmod 700 "$WORK"

compose() { docker compose --env-file /dev/null -p "$PROJECT" -f "$ROOT/docker/compose.yaml" "$@"; }
# The project the installer created: its own compose.yaml and .env, not ours.
installer_compose() {
  env -u METIS_IMAGE -u METIS_PORT -u METIS_BIND docker compose --env-file "$WORK/install/.env" \
    -p "$INSTALLER_PROJECT" -f "$WORK/install/compose.yaml" "$@"
}

redacted_logs() { docker logs --tail "${1:-30}" "$cid" 2>&1 | sed -E 's/[A-Za-z0-9_+\/-]{32,}/[redacted]/g'; }

cleanup() {
  local code=$?
  if [[ ${METIS_DOCKER_TEST_KEEP:-} == 1 ]]; then
    log KEPT "project=$PROJECT image=$IMAGE workdir=$WORK"
  else
    # Before the image goes away: the installer's containers use it.
    if [[ -f $WORK/install/compose.yaml ]]; then
      installer_compose down --volumes --remove-orphans --timeout 30 >"$WORK/installer-down.log" 2>&1 \
        || log CLEANUP_FAILED "installer compose down, see $WORK/installer-down.log"
    fi
    if [[ -n ${METIS_IMAGE:-} ]]; then
      compose down --volumes --remove-orphans --timeout 30 >"$WORK/down.log" 2>&1 \
        || log CLEANUP_FAILED "compose down, see $WORK/down.log"
    fi
    if docker image inspect "$IMAGE" >/dev/null 2>&1; then
      docker image rm "$IMAGE" >/dev/null 2>&1 || log CLEANUP_FAILED "image $IMAGE"
    fi
    rm -rf "$WORK/src" "$WORK/context"
    log CLEANED "project=$PROJECT image=$IMAGE logs=$WORK"
  fi
  return "$code"
}
trap cleanup EXIT

report() {
  local name failed=0
  echo
  echo "| check | result | detail |"
  echo "|---|---|---|"
  for name in "${CHECKS[@]}"; do
    echo "| $name | ${RESULT[$name]:-NOT RUN} | ${DETAIL[$name]:-} |"
    [[ ${RESULT[$name]:-} == OK ]] || failed=1
  done
  return $failed
}

die() { log ABORT "$*"; report; exit 1; }

# ---------------------------------------------------------------- package
if [[ -z $PACKAGE ]]; then
  node -e 'require("node:sqlite");process.exit(process.versions.node.startsWith("22.")?0:1)' 2>/dev/null \
    || die "building a package needs Node 22 with node:sqlite on PATH, found $(node --version)"
  command -v pnpm >/dev/null || die "building a package needs pnpm on PATH"
  [[ -z $(git -C "$ROOT" status --porcelain) ]] || log DIRTY_TREE "uncommitted changes are not part of the package"
  git init -q "$WORK/src" && git -C "$WORK/src" fetch -q "$ROOT" HEAD \
    && git -C "$WORK/src" checkout -q --detach FETCH_HEAD || die "could not export HEAD"
  commit=$(git -C "$WORK/src" rev-parse HEAD)
  version=$(cd "$WORK/src" && node -p 'require("./package.json").version')
  build="set -e
pnpm install --frozen-lockfile --config.node-linker=hoisted
METIS_RELEASE_TAG=v$version METIS_RELEASE_COMMIT=$commit METIS_RELEASE_VERSION=$version pnpm build
node scripts/prepare-native-runtime.mjs
pnpm prune --prod --config.node-linker=hoisted
node -e \"require('node:sqlite');require('node-pty');require.resolve('tsx')\"
METIS_RELEASE_TAG=v$version METIS_PACKAGE_OUTPUT='$BASE/package' node scripts/build-native-package.mjs"
  log PACKAGE_BUILD "commit=$commit version=$version log=$WORK/package-build.log"
  if [[ -n ${METIS_BUILD_WRAPPER:-} ]]; then
    (cd "$WORK/src" && CI=1 "$METIS_BUILD_WRAPPER" "$build") >"$WORK/package-build.log" 2>&1
  else
    (cd "$WORK/src" && CI=1 bash -c "$build") >"$WORK/package-build.log" 2>&1
  fi || die "package build failed, see $WORK/package-build.log"
  asset=$(sed -n 's/^NATIVE_PACKAGE_BUILT //p' "$WORK/package-build.log" | tail -n 1)
  [[ -n $asset ]] || die "package build reported no package"
  PACKAGE="$BASE/package/$asset"
  rm -rf "$WORK/src"
  log PACKAGE_BUILT "$PACKAGE"
fi
[[ -f $PACKAGE ]] || die "package not found: $PACKAGE"

# ---------------------------------------------------------------- image
name=$(basename "$PACKAGE")
if [[ -f $PACKAGE.sha256 ]]; then
  digest=$(cut -d' ' -f1 "$PACKAGE.sha256")
else
  die "checksum file missing: $PACKAGE.sha256"
fi
read -r want_tag want_commit < <(tar -xOzf "$PACKAGE" payload/package-manifest.json \
  | node -e 'const m=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(m.tag,m.commit)')
[[ -n ${want_commit:-} ]] || die "package manifest is unreadable"

mkdir -p "$WORK/context"
cp "$ROOT/docker/Dockerfile" "$ROOT/docker/entrypoint.mjs" "$ROOT/docker/healthcheck.mjs" \
  "$ROOT/docker/metis-setup-token" "$WORK/context/" || die "could not assemble the build context"
ln "$PACKAGE" "$WORK/context/$name" 2>/dev/null || cp "$PACKAGE" "$WORK/context/$name" \
  || die "could not copy the package into the build context"

image_build() { docker build --progress=plain --build-arg PACKAGE_FILE="$name" --build-arg PACKAGE_SHA256="$1" "${@:2}" "$WORK/context"; }

log IMAGE_BUILD "package=$name log=$WORK/image-build.log"
if image_build "$digest" -t "$IMAGE" >"$WORK/image-build.log" 2>&1; then
  size=$(docker image inspect -f '{{.Size}}' "$IMAGE")
  ok image-build "sha256 verified, compressed size=$((size / 1024 / 1024))MiB"
else
  tail -n 15 "$WORK/image-build.log"
  fail image-build "see $WORK/image-build.log"
  die "image build failed"
fi
if image_build "$(printf '0%.0s' {1..64})" --target package >"$WORK/image-reject.log" 2>&1; then
  fail checksum-reject "a wrong SHA-256 was accepted"
elif grep -q PACKAGE_CHECKSUM_MISMATCH "$WORK/image-reject.log"; then
  ok checksum-reject "PACKAGE_CHECKSUM_MISMATCH"
else
  fail checksum-reject "build failed for another reason, see $WORK/image-reject.log"
fi

# ---------------------------------------------------------------- start
port=$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
[[ $port -gt 10000 && $port != 3100 && $port != 8779 && $port != 8787 ]] || die "no free high port, got $port"
export METIS_IMAGE=$IMAGE METIS_PORT=$port METIS_BIND=127.0.0.1 METIS_PUBLIC_URL="" \
  METIS_MEMORY_LIMIT=4g METIS_CPU_LIMIT=2 METIS_STARTUP_TIMEOUT_SECONDS=300
url="http://127.0.0.1:$port"

log COMPOSE_UP "port=$port"
compose up -d >"$WORK/up.log" 2>&1 || { tail -n 15 "$WORK/up.log"; die "compose up failed"; }
cid=$(compose ps -q metis)
[[ -n $cid ]] || die "no container id"
log CONTAINER "id=$cid"

wait_healthy() {
  local start=$SECONDS state last=0
  while :; do
    state=$(docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$cid")
    [[ $state == running/healthy ]] && { waited=$((SECONDS - start)); return 0; }
    if ((SECONDS - start >= 360)); then
      log TIMEOUT "waiting for healthy, state=$state"
      redacted_logs 30
      return 1
    fi
    if ((SECONDS - start - last >= 20)); then
      last=$((SECONDS - start))
      log WAITING "state=$state elapsed=${last}s: $(redacted_logs 1 | cut -c1-200)"
    fi
    sleep 2
  done
}

if wait_healthy; then
  unpacked=$(docker exec "$cid" du -sxm / 2>/dev/null | cut -f1 || true)
  ok healthy "first start ${waited}s, unpacked filesystem ${unpacked:-unknown}MiB"
else
  fail healthy "not healthy after 360s"
  die "container never became healthy"
fi

# ---------------------------------------------------------------- HTTP
request() { curl -sS --max-time 30 -o "$WORK/response" -w '%{http_code}' "$@"; }
json() { node -e 'const b=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(String(eval("b."+process.argv[2])))' "$WORK/response" "$1" 2>/dev/null; }

code=$(request "$url/api/system/version")
got_tag=$(json release.tag)
got_commit=$(json release.commit)
if [[ $code == 200 && $got_tag == "$want_tag" && $got_commit == "$want_commit" ]]; then
  ok version-api "$got_tag ${got_commit:0:8}"
else
  fail version-api "status=$code tag=$got_tag commit=${got_commit:0:8} expected=$want_tag ${want_commit:0:8}"
fi

code=$(request "$url/")
if [[ $code == 200 ]]; then ok index-200; else fail index-200 "status=$code"; fi

# The token and password stay in shell variables and are only passed over pipes.
token=$(compose exec -T metis metis-setup-token 2>"$WORK/token.err" | tr -d '\r\n')
if [[ $token =~ ^[A-Za-z0-9_-]{40,}$ ]]; then
  ok setup-token "length=${#token}"
else
  fail setup-token "unexpected output, length=${#token}"
fi

password=$(node -e 'process.stdout.write(require("crypto").randomBytes(18).toString("base64url"))')
bootstrap() {
  printf '{"action":"bootstrap","setupToken":"%s","username":"smoke-admin","password":"%s","osUsername":"metis"}' "$token" "$password" \
    | request -H 'Content-Type: application/json' --data-binary @- "$url/api/setup"
}
code=$(bootstrap)
if [[ $code == 201 ]]; then
  if compose exec -T metis metis-setup-token >"$WORK/token-after" 2>&1; then
    fail account "created, but the setup token is still handed out"
    : >"$WORK/token-after"
  elif grep -q TOKEN_MISSING "$WORK/token-after"; then
    ok account "201, token removed (TOKEN_MISSING)"
  else
    fail account "created, but the helper gave no TOKEN_MISSING message"
  fi
else
  fail account "bootstrap status=$code error=$(json error)"
fi

secret_digest() { docker exec "$cid" sh -c 'cat /data/secrets/secrets-key /data/secrets/mcp-token | sha256sum'; }
before=$(secret_digest)

log RESTART "compose restart"
if compose restart metis >"$WORK/restart.log" 2>&1 && wait_healthy; then
  login=$(printf '{"username":"smoke-admin","password":"%s"}' "$password" \
    | request -H 'Content-Type: application/json' --data-binary @- "$url/api/auth")
  again=$(bootstrap)
  if [[ $login == 200 && $again == 409 && -n $before && $(secret_digest) == "$before" ]]; then
    ok restart-persistence "healthy after ${waited}s, login=200, setup=409, secrets unchanged"
  else
    fail restart-persistence "login=$login setup=$again"
  fi
else
  fail restart-persistence "not healthy after restart"
fi

# Kill processes from inside the exact container; `docker kill` would count as
# a manual stop and disable the restart policy.
kill_node() {
  docker exec "$cid" node -e '
    const fs = require("fs"); let killed = 0;
    for (const pid of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
      let argv; try { argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0"); } catch { continue; }
      if (/(^|\/)node$/.test(argv[0]) && argv.some((arg) => arg.endsWith(process.argv[1]))) {
        process.kill(Number(pid), "SIGKILL"); killed += 1;
      }
    }
    process.exit(killed ? 0 : 1);' "$1"
}

crash_and_recover() {
  local check=$1 marker=$2 count start
  # Docker only applies the restart policy to containers that ran for 10s.
  sleep 12
  count=$(docker inspect -f '{{.RestartCount}}' "$cid")
  log KILL "container=$cid process=$marker"
  if ! kill_node "$marker" >"$WORK/kill.log" 2>&1; then
    # Killing the supervisor can take the exec session down with it.
    [[ $(docker inspect -f '{{.RestartCount}}' "$cid") != "$count" ]] || sleep 5
  fi
  start=$SECONDS
  until (($(docker inspect -f '{{.RestartCount}}' "$cid") > count)); do
    if ((SECONDS - start > 60)); then
      fail "$check" "no restart within 60s"
      return
    fi
    sleep 1
  done
  if wait_healthy; then ok "$check" "restarted, healthy after ${waited}s"; else fail "$check" "not healthy after restart"; fi
}

crash_and_recover worker-crash-restart worker.ts
if [[ ${RESULT[worker-crash-restart]} == OK ]]; then
  docker logs "$cid" >"$WORK/container.log" 2>&1
  grep -q CHILD_EXITED "$WORK/container.log" || fail worker-crash-restart "no CHILD_EXITED log line"
fi
crash_and_recover main-kill-restart entrypoint.mjs

# ---------------------------------------------------------------- isolation
docker top "$cid" -eo uid,pid,args >"$WORK/top.log" 2>&1
processes=$(tail -n +2 "$WORK/top.log" | wc -l)
foreign=$(tail -n +2 "$WORK/top.log" | awk '$1 != 10001' | wc -l)
if ((processes >= 5 && foreign == 0)); then
  ok uid-10001 "$processes processes"
else
  fail uid-10001 "processes=$processes other-uid=$foreign"
fi

if docker exec "$cid" sh -c '
  for dir in / /opt/metis /opt/metis-docker /etc /var/tmp /usr/local/bin; do
    message=$( { : >"$dir/metis-smoke-probe"; } 2>&1 ) && { echo "writable: $dir"; exit 1; }
    case $message in *[Rr]ead-only*) ;; *) echo "not read-only: $dir $message"; exit 1 ;; esac
  done
  for dir in /data /tmp /run; do : >"$dir/metis-smoke-probe" && rm "$dir/metis-smoke-probe" || exit 1; done
' >"$WORK/readonly.log" 2>&1; then
  ok read-only "writes only to /data and tmpfs"
else
  fail read-only "$(tail -n 1 "$WORK/readonly.log" | cut -c1-120)"
fi

docker inspect "$cid" >"$WORK/inspect.json"
if problems=$(node -e '
  const [c] = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const port = process.argv[2], host = c.HostConfig, bad = [];
  if (host.Privileged) bad.push("privileged");
  if (host.CapAdd && host.CapAdd.length) bad.push("cap-add");
  if (JSON.stringify(host.CapDrop) !== JSON.stringify(["ALL"])) bad.push("cap-drop");
  if (!(host.SecurityOpt || []).includes("no-new-privileges:true")) bad.push("no-new-privileges");
  if (!host.ReadonlyRootfs) bad.push("rootfs");
  if (host.NetworkMode === "host" || host.PidMode === "host") bad.push("host-namespace");
  if (c.Mounts.length !== 1 || c.Mounts[0].Type !== "volume" || c.Mounts[0].Destination !== "/data") bad.push("mounts");
  const bindings = JSON.stringify(host.PortBindings);
  if (bindings !== JSON.stringify({ "3100/tcp": [{ HostIp: "127.0.0.1", HostPort: port }] })) bad.push("ports");
  if (c.Config.User !== "10001:10001") bad.push("user");
  if (bad.length) { console.log(bad.join(",")); process.exit(1); }
' "$WORK/inspect.json" "$port"); then
  ok isolation "not privileged, caps dropped, one volume, one loopback port"
else
  fail isolation "$problems"
fi

# 8787 is 0x2253. Every listener on it must be bound to loopback.
if docker exec "$cid" sh -c 'cat /proc/net/tcp /proc/net/tcp6' >"$WORK/listen.log" 2>&1 \
  && awk '$4 == "0A" && $2 ~ /:2253$/ { seen = 1; if ($2 !~ /^0100007F:/ && $2 !~ /^00000000000000000000000001000000:/) open = 1 }
          END { exit !(seen && !open) }' "$WORK/listen.log"; then
  ok mcp-loopback "8787 listens on loopback only"
else
  fail mcp-loopback "8787 is not loopback-only"
fi

docker logs "$cid" >"$WORK/container.log" 2>&1
leaked=""
key=$(docker exec "$cid" cat /data/secrets/secrets-key)
bearer=$(docker exec "$cid" cat /data/secrets/mcp-token)
for entry in "setup-token:$token" "secrets-key:$key" "mcp-token:$bearer" "password:$password"; do
  value=${entry#*:}
  if ((${#value} < 16)); then
    leaked+=" unchecked:${entry%%:*}"
  elif grep -qF -f <(printf '%s\n' "$value") "$WORK/container.log"; then
    leaked+=" ${entry%%:*}"
  fi
done
unset token password key bearer entry value
if [[ -z $leaked ]]; then
  ok no-secrets-in-logs "$(wc -l <"$WORK/container.log") log lines checked"
else
  fail no-secrets-in-logs "$leaked"
  : >"$WORK/container.log"
fi

erofs=$(grep -cE 'EROFS|Read-only file system' "$WORK/container.log")
if ((erofs == 0)); then
  ok no-erofs
else
  fail no-erofs "$erofs log lines, see $WORK/container.log"
fi

log STOP "compose stop"
start=$SECONDS
compose stop metis >"$WORK/stop.log" 2>&1
took=$((SECONDS - start))
code=$(docker inspect -f '{{.State.ExitCode}}' "$cid")
docker logs "$cid" >"$WORK/stop-container.log" 2>&1
if [[ $code == 0 ]] && ((took < 30)) && tail -n 5 "$WORK/stop-container.log" | grep -q ' STOPPED'; then
  ok graceful-stop "exit 0 after ${took}s"
else
  fail graceful-stop "exit=$code after ${took}s"
fi

# ------------------------------------------------------------- installer
# install/docker.sh against the local image: first run, then a second run
# without --image/--port that has to keep .env, volume and setup token.
port2=$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
case $port2 in 3100 | 8779 | 8787 | "$port") die "no usable free port for the installer run: $port2" ;; esac
url2="http://127.0.0.1:$port2"
volume2=${INSTALLER_PROJECT}_metis-data
installer() {
  env -u METIS_IMAGE -u METIS_PORT -u METIS_BIND COMPOSE_PROJECT_NAME="$INSTALLER_PROJECT" \
    bash "$ROOT/install/docker.sh" --dir "$WORK/install" --non-interactive "$@"
}
problems=""
log INSTALLER "first run port=$port2"
installer --image "$IMAGE" --port "$port2" >"$WORK/installer.log" 2>&1 || problems+=" first-run-rc=$?"
code=$(request "$url2/api/system/version")
[[ $code == 200 ]] || problems+=" version-status=$code"
bindings=$(docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostIp}}:{{.HostPort}} {{end}}{{end}}' \
  "$(installer_compose ps -q metis)" 2>/dev/null)
[[ ${bindings% } == "127.0.0.1:$port2" ]] || problems+=" bindings=${bindings:-none}"
created=$(docker volume inspect -f '{{.CreatedAt}}' "$volume2" 2>/dev/null)
[[ -n $created ]] || problems+=" no-volume"
token=$(installer_compose exec -T metis metis-setup-token 2>"$WORK/installer-token.err" | tr -d '\r\n')
[[ $token =~ ^[A-Za-z0-9_-]{40,}$ ]] || problems+=" token-length=${#token}"
cp "$WORK/install/.env" "$WORK/installer-env.first" 2>/dev/null || problems+=" no-env-file"
log INSTALLER "second run"
installer >"$WORK/installer-second.log" 2>&1 || problems+=" second-run-rc=$?"
grep -q 'START .*update=yes' "$WORK/installer-second.log" || problems+=" second-run-not-an-update"
cmp -s "$WORK/installer-env.first" "$WORK/install/.env" || problems+=" env-changed"
[[ $(docker volume inspect -f '{{.CreatedAt}}' "$volume2" 2>/dev/null) == "$created" ]] || problems+=" volume-replaced"
second=$(installer_compose exec -T metis metis-setup-token 2>>"$WORK/installer-token.err" | tr -d '\r\n')
[[ -n $token && $second == "$token" ]] || problems+=" token-changed"
if [[ -n $token ]]; then
  installer_compose logs --no-color >"$WORK/installer-container.log" 2>&1
  for file in "$WORK/installer.log" "$WORK/installer-second.log" "$WORK/install/install.log" \
    "$WORK/installer-container.log"; do
    if [[ ! -s $file ]]; then
      problems+=" empty:${file##*/}"
    elif grep -qF -f <(printf '%s\n' "$token") "$file"; then
      problems+=" token-in:${file##*/}"
      : >"$file"
    fi
  done
fi
unset token second
if [[ -z $problems ]]; then
  ok installer "healthy on 127.0.0.1:$port2, second run kept .env, volume and token; token in no log"
else
  fail installer "${problems# } (see $WORK/installer*.log)"
fi

report
