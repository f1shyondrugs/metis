#!/usr/bin/env bash
# Run only against an isolated, prebuilt source tree; no network or production data.
set -euo pipefail
artifact=$(realpath "${1:?built synthetic fixture source root}")
out=$(realpath -m "${2:?fresh output directory}")
deps=$(realpath "${3:?compatible dependency directory}")
runtime=$(realpath "${4:?Node installation root}")
image="${5:?local OCI image with browser OS libraries}"
browser_cache=$(realpath "${6:-$HOME/.cache/ms-playwright}")
script=$(realpath "$(dirname "$0")/browser-pressure-bench.mjs")
test -f "$artifact/.next-a/BUILD_ID"
test -z "$(find "$artifact" -maxdepth 1 \( -name '.env*' -o -name data \) -print -quit)"
test -z "$(find "$artifact/.next-a" -maxdepth 1 -name cache -print -quit)"
test "$(readlink "$artifact/node_modules")" = /deps
while read -r key value _; do
  if [[ "$key" == MemAvailable: ]]; then
    (( value > 8388608 )) || { echo "Insufficient host memory reserve" >&2; exit 23; }
    break
  fi
done < /proc/meminfo
mkdir -m 755 "$out"
chown 65534:65534 "$out"
cid=
cleanup() { if [[ -n "$cid" ]]; then docker rm -f "$cid" >/dev/null 2>&1 || :; fi; }
trap cleanup EXIT
cid=$(docker run --pull=never -d --network=none --memory=4g --memory-swap=4g --cpus=2 \
  --cpu-shares=128 --pids-limit=768 --shm-size=256m --read-only --cap-drop=ALL \
  --security-opt no-new-privileges=true --user=65534:65534 --workdir=/sandbox-src \
  --tmpfs /tmp:rw,nosuid,nodev,size=256m \
  --mount "type=bind,src=$artifact,dst=/sandbox-src,readonly" \
  --mount "type=bind,src=$deps,dst=/deps,readonly" \
  --mount "type=bind,src=$runtime,dst=/bench-node,readonly" \
  --mount "type=bind,src=$browser_cache,dst=/offline-browser-runtime,readonly" \
  --mount "type=bind,src=$script,dst=/harness.mjs,readonly" \
  --mount "type=bind,src=$out,dst=/io" --entrypoint /usr/bin/env "$image" \
  -i PATH=/bench-node/bin:/usr/bin:/bin PLAYWRIGHT_BROWSERS_PATH=/offline-browser-runtime \
  METIS_BENCH_PAGE_MIB="${METIS_BENCH_PAGE_MIB:-160}" METIS_BROWSER_IDLE_MS="${METIS_BROWSER_IDLE_MS:-}" \
  METIS_BENCH_MODE="${METIS_BENCH_MODE:-mixed}" \
  /bench-node/bin/node --import /deps/tsx/dist/loader.mjs /harness.mjs)
pid=$(docker inspect -f '{{.State.Pid}}' "$cid")
cg=$(sed -n 's/^0:://p' "/proc/$pid/cgroup")
[[ "$cg" == */"docker-$cid.scope" || "$cg" == */"$cid" ]]
test "$(cat "/sys/fs/cgroup$cg/memory.max")" = 4294967296
printf '%s\n' 3221225472 > "/sys/fs/cgroup$cg/memory.high"
touch "$out/go"
set +e
rc=$(timeout 240 docker wait "$cid")
watchdog=$?
set -e
docker logs "$cid" >"$out/console.log" 2>&1
if (( watchdog != 0 )); then rc="$watchdog"; fi
cat "$out/console.log"
exit "$rc"
