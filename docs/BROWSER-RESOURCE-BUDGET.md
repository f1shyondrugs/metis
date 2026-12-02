# Browser memory budgets and offline acceptance

## Runtime contract

- A normal Chromium process opens a **persistent profile per owner**. Chat tabs use it but are separate sessions. Initial WebSocket resize, frame capture, reconnect, and advisory reads only look up an existing session. A tab can be reopened by a new tab or explicit navigation (the UI offers **Reopen page** on the last known ordinary HTTP(S) URL). Unsaved page state, back/forward history and the old tab handles are not restored. Cookies and other profile data are kept on graceful close. Private sessions are separate and do not reopen from a cached private URL.
- An ordinary session expires after 15 min of inactivity by default (up to one sweep interval later). Under capacity pressure, admission first tries sessions idle for at least 60 s. Passive frames never reset this clock. Real actions and active downloads are pinned; off-screen browsers are not retained indefinitely just because an image socket reconnects. A visible inactive socket waits for browser events instead of polling screenshots.
- Default ordinary capacity: **3** persistent owner profiles, **6** tabs across the web process, **1** concurrent browser/PDF launch. Existing 12/chat and 24/owner limits remain additional caps. The web process reserves startup memory against host `MemAvailable` and effective cgroup-v2 `memory.high`/`memory.max` (including ancestors); other OSes use the host reading. New work can return HTTP **429 browser_capacity** with a two-second retry hint; inactive non-starting actions return **409 browser_inactive**. This is admission control, not a hard renderer RAM cap.
- Chromium profile closure is serialized against reuse. On Linux, if the Playwright close hangs, only the process identity and kernel session of that specific Metis launch are eligible for fallback reaping. If closure cannot be confirmed, the slot and profile remain blocked rather than double-starting. A genuine browser disconnect follows the same cleanup. On non-Linux, failed normal closure blocks reuse; there is no general process-name cleanup. Explicit profile removal uses the same closure path.
- The private credential service stays on its separate process/cgroup and authenticated peer boundary; preview has an owner-only, screenshot/resize-only broker operation that never starts or extends the private session. Private tabs, downloaded data and ordinary profiles are never joined. PDF gets its own fresh ephemeral offline context, shares web headroom and launch slots, and permits **1** concurrent export by default. Busy PDF exports retain the existing retryable 503 contract; this does not change standard Web request semantics.

Bounds (values outside the range fall back to defaults):

| Variable | Default | Range |
|---|---:|---:|
| `METIS_BROWSER_IDLE_MS` | 900000 | 1000–3600000 |
| `METIS_BROWSER_MAX_CONTEXTS` | 3 | 1–32 |
| `METIS_BROWSER_MAX_TABS` | 6 | 1–256 |
| `METIS_BROWSER_MAX_STARTS` | 1 | 1–8 |
| `METIS_PDF_MAX_CONCURRENT` | 1 | 1–4 |

## Reproduce

1. Check out the baseline and candidate in different clean worktrees. Build the candidate using `bash scripts/build-production-slot.sh .next-a` in a bounded **test** unit with fresh HOME/data and a compatible package lock/runtime. Never build in the live slot. Run `pnpm typecheck` and the focused regressions:

   ```sh
   pnpm exec tsx --test --test-concurrency=1 \
     tests/browser-resource-lifecycle.test.ts tests/browser-capacity-http.test.ts tests/browser-stream-lifecycle.test.ts \
     tests/browser-login-target.test.ts tests/protected-browser-routing.test.ts \
     tests/memory-cleanup.test.ts tests/document-export.test.ts
   # In a disposable, unprivileged Linux environment with a working Chromium sandbox:
   pnpm exec tsx --test --test-concurrency=1 \
     tests/browser-secure-input.test.ts tests/browser-screenshot-sensitivity.test.ts \
     tests/browser-login-preflight.test.ts tests/browser-login-redirect.test.ts \
     tests/workspace-export-api.test.ts
   ```

2. Stage allowlisted source and its matching `.next-a` output (exclude `.next-a/cache`, all `.env*`, DB/profiles, logs, owner files, credentials). Make the staged files readable to UID 65534 and set its `node_modules` symlink to `/deps`. Use a locally available OCI image with the installed browser's libraries, and an isolated fresh output directory for each run. The runner requires Docker/cgroup v2 and briefly writes **only the new container's** `memory.high`, after verifying the container identity. It binds no host port, uses no external network, tests an authenticated chat list and adds a synthetic healthy worker heartbeat so the status check does not fail because the real worker is intentionally absent. Gateway/provider integrations are not benchmarked.

   ```sh
   bash scripts/browser-pressure-bench.sh "$BASELINE_STAGE" "$LOGS/before" "$DEPS" "$NODE_ROOT" "$IMAGE" "$BROWSER_CACHE"
   bash scripts/browser-pressure-bench.sh "$CANDIDATE_STAGE" "$LOGS/after" "$DEPS" "$NODE_ROOT" "$IMAGE" "$BROWSER_CACHE"
   METIS_BENCH_MODE=contracts METIS_BROWSER_IDLE_MS=2000 METIS_BENCH_PAGE_MIB=8 \
     bash scripts/browser-pressure-bench.sh "$CANDIDATE_STAGE" "$LOGS/contracts" "$DEPS" "$NODE_ROOT" "$IMAGE" "$BROWSER_CACHE"
   python3 scripts/browser-pressure-summary.py "$LOGS/before/report.json" "$LOGS/after/report.json" --accept
   # Run again with fresh dirs and METIS_BENCH_PAGE_MIB=200 for the sharper pressure edge.
   # Synthetic separate one-worker ingress test; run as a non-root user on free loopback ports:
   python3 scripts/browser-pressure-nginx.py
   ```

Evidence: `report.json`, interval samples `samples.ndjson`, console and app logs. Cgroup memory includes the small test driver and loopback fixture; default sampling 500 ms. Browser roots are process-count proxies for ordinary profile contexts, not CDP enumeration; browser actions report tabs and the preview reports frames. Node fields are `process.memoryUsage()` from the web main isolate (`arrayBuffers` is included in `external`). Browser PSS covers readable browser processes in the fixture cgroup, which is not the same metric as cgroup allocation. PSI `total` is cumulative in microseconds; subtract phase endpoints rather than comparing absolute totals. HTTP p95 includes reading the response body and excludes browser action endpoints.

## Rollout and rollback — approval required

1. Keep the currently active app/worker artifact, release ID and live routing as return points. Recheck both actual running generations and validate live config (do not overwrite the live slot). Verify zero backlog/active browser actions and no active credential flows before any change. Never force-deploy this candidate without a separate explicit instruction.
2. The new web expects the protected-browser service's `owner_preview` operation. Verify that the approved release path upgrades both components together, or upgrades the backward-compatible private service first. Preserve its peer verification, key, persistent credential database and service restrictions. Do not copy production keys to test fixtures or use unmanaged restarts.
3. Build and activate the authorized commit through the target host's documented release procedure. Record the serving commit and build identity; verify the live app/worker version API, the three Web routes, the authenticated browser UI and a protected login using a dedicated test identity. Observe 429s, HTTP p95/timeouts, memory events/PSI, active Chromium process counts, and ingress connection errors before increasing limits.
4. To roll back, restore the previous compatible app and private-service generation using the same release procedure and verify live IDs/routes. If restoration is staged, roll back the app first: older apps do not require `owner_preview`, but restoring the old private service first would break preview for the new app. This patch needs no schema migration, profile deletion or credential reset.
5. Ingress sizing is independent. A proxied WebSocket holds roughly two connections in the inner worker; verify both its process limit and file-descriptor limit. This patch changes neither nginx nor systemd. If slot exhaustion persists, A/B a dedicated ingress edit at one worker (e.g. 768 slots with measured descriptor headroom); archive the current configuration, use the approved ingress mechanism with a config check and graceful reload, verify mixed upgraded/normal traffic, and revert that exact edit/reload if regressions appear. Raising connection slots alone cannot fix direct Node timeouts.

Separate ordinary browser process/cgroup: consider only if held, active renderers still displace Web capacity after admission controls, not on the basis of PSS summed across unrelated instants. Keep account/chat permissions from the trusted app; require peer-authenticated transport with bounded messages, and cover events, images, download storage and reconnect from a fresh worker. Do not proxy browser sockets as if they were interchangeable with protected login or PDF services. A single heavy page, more simultaneously connected viewers, a large/long-lived download or external services are not guaranteed safe by these admission estimates; confirm via a localized follow-up rather than raising the Web memory cap reflexively.
