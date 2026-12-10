import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-automation-log-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, CHAT_LEGACY_HEADER_AUTH: "false",
  CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "",
});
after(() => rmSync(root, { recursive: true, force: true }));

test("automation summaries include only retained personal outcomes owned by both sides of the join", async () => {
  const [auth, chats, dbModule, route, projects] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"),
    import("../app/api/error-logs/summary/route"), import("../server/projects/projects"),
  ]);
  // The first account on a database is the host admin; keep it separate so the
  // owner below is an ordinary account and host scopes are forbidden for it.
  const admin = auth.createUser("synthetic-auto-admin", "synthetic-password");
  const owner = auth.createUser("synthetic-auto-owner", "synthetic-password");
  const other = auth.createUser("synthetic-auto-other", "synthetic-password");
  const mine = chats.createChat("Private chat", undefined, owner.id);
  const foreign = chats.createChat("Foreign chat", undefined, other.id);
  const incognito = chats.createChat("Incognito chat", undefined, owner.id, undefined, { incognito: true });
  const project = projects.createProject({ ownerId: owner.id, name: "Synthetic project" });
  const team = chats.createChat("Project chat", undefined, owner.id, undefined, { projectId: project.id });
  const db = dbModule.getDatabase();
  const base = Date.now() - 1500;
  const stamp = (ts: number) => new Date(ts).toISOString();
  const insertAutomation = db.prepare(`
    INSERT INTO automations(id, owner_id, chat_id, project_id, name, prompt, schedule_kind, schedule_value, created_at, updated_at)
    VALUES(?, ?, ?, ?, 'sensitive name', 'sensitive prompt', 'once', 'fixture date', ?, ?)
  `);
  const automation = (userId: string, chatId: string, projectId: string | null = null) => {
    const id = randomUUID();
    insertAutomation.run(id, userId, chatId, projectId, stamp(base), stamp(base));
    return id;
  };
  const insertRun = db.prepare(`
    INSERT INTO automation_runs(id, automation_id, chat_id, status, completed_at, created_at, result_preview, error)
    VALUES(?, ?, ?, ?, ?, ?, 'sensitive result', 'sensitive error')
  `);
  const run = (id: string, chatId: string, status: string, ts: number | null) =>
    insertRun.run(randomUUID(), id, chatId, status, ts === null ? null : stamp(ts), stamp(base - 100));
  const owned = automation(owner.id, mine.id);
  const notOwned = automation(other.id, foreign.id);
  const teamOwned = automation(owner.id, team.id, project.id);
  run(owned, mine.id, "completed", base);
  run(owned, mine.id, "error", base - 5);
  run(owned, mine.id, "cancelled", base - 10);
  run(owned, mine.id, "running", base + 1);
  run(owned, mine.id, "queued", null);
  run(owned, mine.id, "completed", null);
  run(owned, mine.id, "completed", base - 8 * 86_400_000);
  run(owned, mine.id, "completed", base + 60_000);
  run(notOwned, foreign.id, "completed", base + 1);
  run(notOwned, mine.id, "completed", base + 2);
  run(owned, foreign.id, "completed", base + 3);
  run(owned, incognito.id, "completed", base + 4);
  run(owned, team.id, "completed", base + 5);
  run(teamOwned, mine.id, "completed", base + 6);
  const token = auth.createUserSession(owner.id).token;
  const read = (query: string, authenticated = true) => route.GET(new Request("http://fixture/api/error-logs/summary?" + query, {
    headers: authenticated ? { cookie: auth.CHAT_COOKIE + "=" + token } : {},
  }));
  const expected = ["info", "error", "info"].map((level, i) => ({ ts: base - i * 5, level, source: "automation-runs" }));
  assert.equal((await read("source=automation-runs", false)).status, 401);
  assert.equal((await read("scope=host&source=automation-runs")).status, 403);
  const adminToken = auth.createUserSession(admin.id).token;
  const adminHostFilter = await route.GET(new Request("http://fixture/api/error-logs/summary?scope=host&source=automation-runs", {
    headers: { cookie: auth.CHAT_COOKIE + "=" + adminToken },
  }));
  assert.equal(adminHostFilter.status, 400);
  const response = await read("source=automation-runs&userId=" + other.id);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /private.*no-store/);
  assert.deepEqual(await response.json(), { logs: expected });
  assert.deepEqual(await (await read("source=automation-runs&level=error")).json(), { logs: [expected[1]] });
  assert.deepEqual(await (await read("source=automation-runs&level=warn")).json(), { logs: [] });
  assert.deepEqual(await (await read("source=automation-runs&limit=1")).json(), { logs: [expected[0]] });
  assert.deepEqual(await (await read("source=automation-runs&since=" + (base + 1))).json(), { logs: [] });
  assert.deepEqual((await (await read("")).json()).logs, expected);
});
