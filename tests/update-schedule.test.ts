import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { UpdateSchedule } from "../server/updates/update-schedule";

const endpoint = "http://localhost/api/admin/system/update-schedule";
const admin = "fixture-host-admin";
const member = "fixture-member";
const lastRunKey = "2026-11-15 02:15";
type ScheduleResponse = { schedule: UpdateSchedule; nextRunAt: string | null };

function get(session = admin) {
  return new Request(endpoint, { headers: session ? { cookie: `ai_chat_auth=${session}` } : {} });
}

function put(body: unknown, session = admin, raw = false) {
  return new Request(endpoint, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...(session ? { cookie: `ai_chat_auth=${session}` } : {}),
    },
    body: raw ? String(body) : JSON.stringify(body),
  });
}

function assertNextRun({ schedule, nextRunAt }: ScheduleResponse) {
  assert.ok(nextRunAt);
  const formatted = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: schedule.timezone,
  }).format(new Date(nextRunAt));
  assert.equal(formatted, schedule.time);
}

test("server update schedule keeps time edits and enable/disable independent", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "metis-update-schedule-"));
  Object.assign(process.env, {
    AI_CHAT_ROOT: root,
    AI_CHAT_INSTALL_DIR: root,
    CHAT_DATA_DIR: root,
    CHAT_DB_PATH: path.join(root, "chat.sqlite"),
    AI_CHAT_MCP_STATE_DIR: path.join(root, "mcp-state"),
    CHAT_PASSWORD: "",
    METIS_AI_BOOTSTRAP_PASSWORD: "",
    METIS_AI_ADMIN_USERNAMES: "",
    CHAT_LEGACY_HEADER_AUTH: "false",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { getDatabase } = await import("../server/db/sqlite");
  const db = getDatabase();
  try {
    for (const [id, isAdmin] of [[admin, 1], [member, 0]] as const) {
      db.prepare("INSERT INTO users(id, username, password_hash, created_at, is_admin) VALUES (?, ?, ?, ?, ?)")
        .run(id, id, "test-only", new Date().toISOString(), isAdmin);
      db.prepare("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)")
        .run(createHash("sha256").update(id).digest("hex"), id, new Date(Date.now() + 60_000).toISOString());
    }
    const api = await import("../app/api/admin/system/update-schedule/route");
    const { saveUpdateSchedule } = await import("../server/updates/update-schedule");
    const read = async (): Promise<ScheduleResponse> => {
      const response = await api.GET(get());
      assert.equal(response.status, 200);
      return response.json();
    };
    const write = async (body: unknown): Promise<ScheduleResponse> => {
      const response = await api.PUT(put(body));
      assert.equal(response.status, 200);
      return response.json();
    };

    await t.test("active time and timezone changes round-trip and recompute next check", async () => {
      saveUpdateSchedule({ enabled: true, time: "02:15", timezone: "UTC", lastRunKey });
      const saved = await write({ time: "04:37", timezone: "Europe/Berlin" });
      assert.deepEqual(saved.schedule, { enabled: true, time: "04:37", timezone: "Europe/Berlin", lastRunKey });
      assertNextRun(saved);
      const persisted = await read();
      assert.deepEqual(persisted.schedule, saved.schedule);
      assertNextRun(persisted);
    });

    await t.test("enable-only updates preserve saved fields; disabled drafts and legacy combined requests still work", async () => {
      saveUpdateSchedule({ enabled: true, time: "04:37", timezone: "Europe/Berlin", lastRunKey });
      const disabled = await write({ enabled: false });
      assert.deepEqual(disabled, {
        schedule: { enabled: false, time: "04:37", timezone: "Europe/Berlin", lastRunKey },
        nextRunAt: null,
      });
      const savedWhileDisabled = await write({ time: "23:58", timezone: "America/New_York" });
      assert.equal(savedWhileDisabled.schedule.enabled, false);
      assert.equal(savedWhileDisabled.nextRunAt, null);
      const reenabled = await write({ enabled: true });
      assert.deepEqual(reenabled.schedule, { ...savedWhileDisabled.schedule, enabled: true });
      assertNextRun(reenabled);
      const legacy = await write({ enabled: false, time: "07:21", timezone: "Asia/Tokyo" });
      assert.deepEqual(legacy, {
        schedule: { enabled: false, time: "07:21", timezone: "Asia/Tokyo", lastRunKey },
        nextRunAt: null,
      });
      assert.deepEqual(await read(), legacy);
    });

    await t.test("rejected requests cannot change the stored state", async () => {
      saveUpdateSchedule({ enabled: false, time: "07:21", timezone: "Asia/Tokyo", lastRunKey });
      const before = await read();
      assert.equal((await api.GET(get(""))).status, 401);
      assert.equal((await api.GET(get(member))).status, 403);
      assert.equal((await api.PUT(put({ enabled: true }, ""))).status, 401);
      assert.equal((await api.PUT(put({ enabled: true }, member))).status, 403);
      for (const body of [
        null,
        [],
        {},
        { enabled: "false" },
        { enabled: true, time: "" },
        { time: "24:00" },
        { time: "03:60" },
        { time: 3 },
        { time: "00:23", timezone: "Invalid/Timezone" },
        { timezone: "" },
      ]) {
        const response = await api.PUT(put(body));
        assert.equal(response.status, 400, JSON.stringify(body));
      }
      assert.equal((await api.PUT(put("{", admin, true))).status, 400);
      assert.deepEqual(await read(), before);
    });

    const scheduleModule = await import("../server/updates/update-schedule");
    const { config } = await import("../server/runtime/config");
    const { queryErrorLogs } = await import("../server/runtime/error-logs");
    const storeRaw = (value: unknown) => {
      db.prepare("INSERT OR REPLACE INTO settings (key, owner_id, data) VALUES (?, NULL, ?)")
        .run("system:update-schedule", JSON.stringify(value));
    };
    const schedulerLogs = () => queryErrorLogs({ source: "system", limit: 200 })
      .filter((row) => row.sessionLabel === "update-scheduler");

    await t.test("a corrupted stored timezone falls back to UTC instead of disabling the scheduler", () => {
      storeRaw({ enabled: true, time: "03:00", timezone: "Invalid/Zone" });
      assert.equal(scheduleModule.getUpdateSchedule().timezone, "UTC");
      assert.doesNotThrow(() => scheduleModule.nextUpdateAt());
      assert.ok(scheduleModule.nextUpdateAt());
    });

    await t.test("saving never persists a timezone the runtime cannot resolve", () => {
      storeRaw({ enabled: true, time: "03:00", timezone: "Europe/Berlin" });
      const saved = scheduleModule.saveUpdateSchedule({ timezone: "Invalid/Zone" });
      assert.equal(saved.timezone, "Europe/Berlin");
      assert.equal(scheduleModule.getUpdateSchedule().timezone, "Europe/Berlin");
    });

    type Deps = NonNullable<Parameters<typeof scheduleModule.runUpdateScheduleTick>[0]>;
    const manifest = {
      schemaVersion: 1,
      version: "1.0.40",
      packageVersion: "1.0.40",
      tag: "v1.0.40",
      commit: "aaaaaaaa",
      channel: "stable" as const,
      isRelease: true,
      builtAt: "2026-12-01T00:00:00.000Z",
    };
    const availableUpdate = {
      channel: "releases" as const,
      status: "update-available",
      latestTag: "v1.0.41",
      currentRef: "v1.0.40",
      currentManifest: manifest,
      updateAvailable: true,
    };
    const dueNow = () => new Date("2026-12-10T03:00:20Z");
    const arm = () => storeRaw({ enabled: true, time: "03:00", timezone: "UTC" });
    const harness = (overrides: Partial<Record<keyof Deps, unknown>> = {}) => {
      const calls = { check: 0, started: [] as unknown[], polls: 0, sleeps: [] as number[] };
      const deps = {
        now: dueNow,
        sleep: async (ms: number) => { calls.sleeps.push(ms); },
        pollMs: 2_000,
        deadlineMs: 10_000,
        resolveGithubRepo: async () => "example/repository",
        checkForUpdate: async () => { calls.check += 1; return availableUpdate; },
        startInstallerUpdateJob: async (input: unknown, range: unknown) => {
          calls.started.push({ input, range });
          return { jobId: "job-1", status: "preparing", startedAt: "2026-12-10T03:00:20.000Z", logs: [] };
        },
        getUpdateJob: () => { calls.polls += 1; return { jobId: "job-1", status: "ready", startedAt: "", logs: [] }; },
        ...overrides,
      };
      return { calls, deps: deps as unknown as Partial<Deps> };
    };

    await t.test("tick stays idle while disabled, outside the due minute, and once the day's run was recorded", async () => {
      const { calls, deps } = harness();
      storeRaw({ enabled: false, time: "03:00", timezone: "UTC" });
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "disabled");
      arm();
      assert.equal(await scheduleModule.runUpdateScheduleTick({ ...deps, now: () => new Date("2026-12-10T02:59:59Z") }), "not-due");
      assert.equal(await scheduleModule.runUpdateScheduleTick({ ...deps, now: () => new Date("2026-12-10T03:01:00Z") }), "not-due");
      assert.equal(calls.check, 0);
      storeRaw({ enabled: true, time: "03:00", timezone: "UTC", lastRunKey: "2026-12-10 03:00" });
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "already-ran");
      assert.equal(calls.check, 0);
    });

    await t.test("tick uses the configured timezone for the due minute and the per-day run key", async () => {
      const { calls, deps } = harness({ checkForUpdate: async () => { calls.check += 1; return { ...availableUpdate, updateAvailable: false }; } });
      storeRaw({ enabled: true, time: "04:00", timezone: "Europe/Berlin" });
      // 02:59Z is 03:59 and 04:00Z is 05:00 in Berlin in December (UTC+1): neither is the due minute.
      assert.equal(await scheduleModule.runUpdateScheduleTick({ ...deps, now: () => new Date("2026-12-10T02:59:59Z") }), "not-due");
      assert.equal(await scheduleModule.runUpdateScheduleTick({ ...deps, now: () => new Date("2026-12-10T04:00:20Z") }), "not-due");
      // 03:00Z is 04:00 in Berlin: due, and the key uses the local date and time.
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "no-update");
      assert.equal(scheduleModule.getUpdateSchedule().lastRunKey, "2026-12-10 04:00");
      assert.equal(calls.check, 1);
    });

    await t.test("tick starts one installer update on the releases channel and records the run before updating", async () => {
      arm();
      const seenKeys: Array<string | undefined> = [];
      const { calls, deps } = harness({
        startInstallerUpdateJob: async (input: unknown, range: unknown) => {
          seenKeys.push(scheduleModule.getUpdateSchedule().lastRunKey);
          calls.started.push({ input, range });
          return { jobId: "job-1", status: "preparing", startedAt: "", logs: [] };
        },
      });
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "updated");
      assert.deepEqual(seenKeys, ["2026-12-10 03:00"]);
      assert.equal(calls.started.length, 1);
      const { input, range } = calls.started[0] as { input: Record<string, unknown>; range: Record<string, unknown> };
      assert.deepEqual(input, {
        root: config.root,
        installDir: config.installDir,
        repository: "example/repository",
        docker: config.docker,
        channel: "releases",
        tag: "v1.0.41",
        serviceName: config.serviceName,
        dataDir: config.dataDir,
      });
      assert.equal(range.toTag, "v1.0.41");
      assert.equal(range.fromTag, "v1.0.40");
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "already-ran");
      assert.equal(calls.started.length, 1);
      const messages = schedulerLogs().filter((row) => row.level === "info").map((row) => row.message).join("\n");
      assert.match(messages, /v1\.0\.41/);
    });

    await t.test("tick reports nothing to do when the installation is current", async () => {
      arm();
      const { calls, deps } = harness({ checkForUpdate: async () => ({ ...availableUpdate, updateAvailable: false }) });
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "no-update");
      assert.equal(calls.started.length, 0);
    });

    await t.test("tick logs a lookup failure with cause and next step, and still counts the day as attempted", async () => {
      arm();
      const before = schedulerLogs().length;
      const { calls, deps } = harness({
        checkForUpdate: async () => { throw new Error("GitHub release lookup failed (403)."); },
      });
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "failed");
      assert.equal(calls.started.length, 0);
      assert.equal(scheduleModule.getUpdateSchedule().lastRunKey, "2026-12-10 03:00");
      const rows = schedulerLogs();
      assert.equal(rows.length, before + 1);
      const row = rows[0];
      assert.equal(row.level, "error");
      assert.match(row.message, /GitHub release lookup failed \(403\)/);
      assert.match(row.message, /03:00/);
      assert.match(row.message, /Settings/);
      assert.equal(row.context?.runKey, "2026-12-10 03:00");
    });

    await t.test("tick surfaces a failed installer job and a job that never finishes", async () => {
      arm();
      const failed = harness({
        getUpdateJob: () => ({ jobId: "job-1", status: "failed", startedAt: "", logs: [], error: "Package SHA256 mismatch" }),
      });
      assert.equal(await scheduleModule.runUpdateScheduleTick(failed.deps), "failed");
      assert.ok(schedulerLogs().some((row) => row.level === "error" && /Package SHA256 mismatch/.test(row.message)));

      storeRaw({ enabled: true, time: "03:00", timezone: "UTC" });
      const stuck = harness({
        getUpdateJob: () => ({ jobId: "job-1", status: "preparing", startedAt: "", logs: [] }),
        pollMs: 1_000,
        deadlineMs: 3_000,
      });
      assert.equal(await scheduleModule.runUpdateScheduleTick(stuck.deps), "timeout");
      assert.equal(stuck.calls.sleeps.length, 3);
      assert.ok(schedulerLogs().some((row) => row.level === "warn" && /did not finish/.test(row.message)));

      storeRaw({ enabled: true, time: "03:00", timezone: "UTC" });
      const missing = harness({ getUpdateJob: () => null, pollMs: 1_000, deadlineMs: 2_000 });
      assert.equal(await scheduleModule.runUpdateScheduleTick(missing.deps), "timeout");
    });

    await t.test("tick refuses to overlap itself", async () => {
      arm();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const first = harness({ checkForUpdate: async () => { await gate; return { ...availableUpdate, updateAvailable: false }; } });
      const running = scheduleModule.runUpdateScheduleTick(first.deps);
      const second = harness();
      assert.equal(await scheduleModule.runUpdateScheduleTick(second.deps), "busy");
      assert.equal(second.calls.check, 0);
      release();
      assert.equal(await running, "no-update");
    });

    await t.test("tick survives a corrupted stored timezone", async () => {
      storeRaw({ enabled: true, time: "03:00", timezone: "Invalid/Zone" });
      const { deps } = harness();
      assert.equal(await scheduleModule.runUpdateScheduleTick(deps), "updated");
    });
  } finally {
    db.close();
  }
});
