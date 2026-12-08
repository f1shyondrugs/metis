import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { searchSettings, settingsSearchEntries } from "../features/settings/navigation/settings-navigation";

test("application logs are discoverable under General for members and host admins", () => {
  for (const admin of [false, true]) {
    const [entry] = searchSettings(settingsSearchEntries(admin), "application logs");
    assert.equal(entry?.sectionId, "settings-application-logs");
    assert.equal(entry?.tab, "general");
  }
});

test("Settings logs HTTP and SQLite enforce account isolation, host authorization and safe projections", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "metis-settings-logs-"));
  Object.assign(process.env, {
    CHAT_DATA_DIR: root,
    CHAT_DB_PATH: path.join(root, "chat.sqlite"),
    AI_CHAT_ROOT: root,
    CHAT_PASSWORD: "",
    CHAT_LEGACY_HEADER_AUTH: "false",
    METIS_AI_BOOTSTRAP_PASSWORD: "",
  });
  const { getDatabase } = await import("../server/db/sqlite");
  const { GET } = await import("../app/api/error-logs/summary/route");
  const { POST } = await import("../app/api/error-logs/route");
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, "http://fixture");
      const chunks = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString();
      const request = new Request(url, {
        method: req.method, headers: { cookie: req.headers.cookie ?? "" },
        ...(req.method === "POST" ? { body } : {}),
      });
      const response = await (req.method === "POST" ? POST(request) : GET(request));
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
    } catch {
      res.writeHead(500).end();
    }
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const { CHAT_COOKIE, createUser, createUserSession } = await import("../server/auth/auth");
    const { isHostAdmin } = await import("../server/auth/user-access");
    const { captureApiError, logError } = await import("../server/runtime/error-logs");
    const { upsertUpdateHistoryEntry } = await import("../server/updates/update-history");
    const admin = createUser("logs-admin", "synthetic-password");
    const member = createUser("logs-member", "synthetic-password");
    const empty = createUser("logs-empty", "synthetic-password");
    const db = getDatabase();
    db.prepare("UPDATE users SET is_admin = CASE WHEN id = ? THEN 1 ELSE 0 END").run(admin.id);
    assert.equal(isHostAdmin(admin.id), true);
    assert.equal(isHostAdmin(member.id), false);

    const cookie = (id: string) => CHAT_COOKIE + "=" + createUserSession(id).token;
    const memberCookie = cookie(member.id);
    const adminCookie = cookie(admin.id);
    const read = (session?: string, query = "") => fetch(origin + "/api/error-logs/summary" + query, {
      headers: session ? { cookie: session } : {},
    });
    const now = Date.now() - 10_000;
    const seed = (ts: number, source: "frontend" | "worker" | "system", userId?: string, level: "error" | "warn" = "error") =>
      assert.ok(logError({
        ts, source, userId, level,
        message: "synthetic unlabelled secret", stack: "synthetic stack",
        context: { token: "synthetic token" }, chatId: "synthetic-chat", sessionLabel: "synthetic-session",
      }) > 0);

    for (let i = 0; i < 55; i++) seed(now - i, i % 2 === 0 ? "frontend" : "worker", member.id);
    seed(now + 1, "worker", admin.id);
    seed(now + 2, "frontend");
    seed(now + 3, "system", member.id, "warn");
    seed(now + 4, "system", admin.id);
    seed(now - 8 * 86_400_000, "worker", admin.id);

    seed(Date.now() + 60_000, "worker", member.id);
    assert.equal((await read()).status, 401);
    assert.equal((await read(undefined, "?scope=host")).status, 401);
    assert.equal((await read(memberCookie, "?scope=host")).status, 403);
    assert.equal((await read(undefined, "?scope=services")).status, 401);
    assert.equal((await read(memberCookie, "?scope=services")).status, 403);
    assert.equal((await read(adminCookie, "?scope=services&source=worker")).status, 400);
    assert.equal((await read(adminCookie, "?scope=all")).status, 400);
    const result = await read(memberCookie, "?limit=9999&since=1&userId=" + admin.id);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    const body = await result.json();
    assert.deepEqual(body.logs, [
      { ts: now + 3, level: "warn", source: "system" },
      ...Array.from({ length: 49 }, (_, i) => ({
        ts: now - i, level: "error", source: i % 2 === 0 ? "frontend" : "worker",
      })),
    ]);
    assert.deepEqual(await (await read(adminCookie, "?userId=" + member.id)).json(), {
      logs: [{ ts: now + 4, level: "error", source: "system" }, { ts: now + 1, level: "error", source: "worker" }],
    });
    assert.deepEqual(await (await read(cookie(empty.id))).json(), { logs: [] });
    assert.deepEqual(await (await read(memberCookie, "?source=worker&limit=1")).json(), {
      logs: [{ ts: now - 1, level: "error", source: "worker" }],
    });
    assert.deepEqual(await (await read(memberCookie, "?source=system&level=warn&since=" + (now + 2))).json(), {
      logs: [{ ts: now + 3, level: "warn", source: "system" }],
    });
    assert.equal((await read(memberCookie, "?source=unknown")).status, 400);
    assert.equal((await read(memberCookie, "?level=unknown")).status, 400);

    const captureRequest = new Request("http://fixture/api/projects?token=synthetic", { headers: { cookie: memberCookie } });
    captureApiError("/api/projects GET", new Error("synthetic API failure"), captureRequest, { userId: admin.id });
    captureApiError("/api/projects GET", new Error("unowned failure"));
    assert.deepEqual(db.prepare("SELECT user_id FROM error_logs WHERE source = 'api' ORDER BY id").all().map(row => row.user_id), [member.id, null]);
    const apiLogs = (await (await read(memberCookie, "?source=api")).json()).logs;
    assert.deepEqual(apiLogs.map(({ ts, ...rest }: { ts: number }) => ({ ...rest, validTime: ts >= now })), [
      { level: "error", source: "api", validTime: true },
    ]);
    assert.deepEqual(await (await read(adminCookie, "?source=api")).json(), { logs: [] });
    assert.equal((await read(undefined, "?details=1")).status, 401);
    assert.equal((await read(memberCookie, "?scope=host&details=1")).status, 403);
    const { createChat } = await import("../server/db/db-store");
    const ownChat = createChat("Synthetic own chat", undefined, member.id);
    const foreignChat = createChat("Synthetic foreign chat", undefined, admin.id);
    const incognitoChat = createChat("Synthetic incognito", undefined, member.id, undefined, { incognito: true });
    const details = (query: string, session = memberCookie) => read(session, "?details=1&" + query);
    const privateText = "synthetic unlabelled secret";
    for (const [at, chatId, context] of [
      [now + 11, ownChat.id, { route: "/api/chats/[id]/fork", request: privateText }],
      [now + 12, undefined, { route: "/api/chats/[id]/fork", chatId: foreignChat.id }],
      [now + 13, incognitoChat.id, { route: "/api/chats/[id]/fork" }],
      [now + 14, undefined, { route: "https://example.invalid/?password=" + privateText }],
    ] as const) {
      assert.ok(logError({
        ts: at, userId: member.id, level: "error", source: "api", chatId, context,
        message: at === now + 14 ? privateText : "SQLITE_BUSY: " + privateText,
        stack: privateText,
      }));
    }
    const detailResponse = await details("source=api&since=" + (now + 11) + "&userId=" + admin.id);
    assert.equal(detailResponse.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await detailResponse.json(), { logs: [
      { ts: apiLogs[0].ts, level: "error", source: "api", detail: {
        operation: "Load projects", message: "This action failed. A more specific diagnostic is not available.",
      } },
      ...[now + 14, now + 13, now + 12].map(ts => ({ ts, level: "error", source: "api" })),
      { ts: now + 11, level: "error", source: "api", detail: {
        operation: "Fork conversation",
        message: "The database was busy. Try the action again in a moment.", code: "DATABASE_BUSY",
      } },
    ] });
    assert.deepEqual(await (await details("source=api&userId=" + member.id, adminCookie)).json(), { logs: [] });
    assert.deepEqual(await (await details("source=api&userId=" + member.id, cookie(empty.id))).json(), { logs: [] });

    const posted = await fetch(origin + "/api/error-logs", {
      method: "POST", headers: { cookie: memberCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ entries: [{
        ts: now, source: "system", level: "info", userId: admin.id, message: "synthetic spoof",
        context: { scope: "host", phase: "failed" },
      }] }),
    });
    assert.equal(posted.status, 202);
    assert.deepEqual(await (await read(memberCookie, "?source=system&level=info")).json(), {
      logs: [{ ts: now, source: "system", level: "info" }],
    });
    assert.deepEqual(await (await read(adminCookie, "?source=system&level=info")).json(), { logs: [] });

    const iso = (ts: number) => new Date(ts).toISOString();
    const seedAudit = db.prepare(`
      INSERT INTO remote_audit (id, owner_id, source, action, request_data, result_data, status, error, created_at)
      VALUES (?, ?, 'agent', 'synthetic action', 'synthetic request', 'synthetic result', ?, 'synthetic error', ?)
    `);
    seedAudit.run("remote-member-error", member.id, "error", iso(now + 5));
    seedAudit.run("remote-member-denied", member.id, "denied", iso(now + 6));
    seedAudit.run("remote-member-completed", member.id, "completed", iso(now + 7));
    seedAudit.run("remote-member-running", member.id, "running", iso(now + 8));
    seedAudit.run("remote-member-invalid", member.id, "Completed", iso(now + 9));
    seedAudit.run("remote-member-old", member.id, "completed", iso(now - 8 * 86_400_000));
    seedAudit.run("remote-member-future", member.id, "completed", iso(Date.now() + 60_000));
    seedAudit.run("remote-admin-error", admin.id, "error", iso(now + 7));
    seedAudit.run("remote-admin-completed", admin.id, "completed", iso(now + 8));
    const memberInfo = { ts: now + 7, source: "remote-audit", level: "info" };
    const memberWarning = { ts: now + 6, source: "remote-audit", level: "warn" };
    const memberError = { ts: now + 5, source: "remote-audit", level: "error" };
    assert.deepEqual(await (await read(memberCookie, "?source=remote-audit")).json(), {
      logs: [memberInfo, memberWarning, memberError],
    });
    assert.deepEqual(await (await read(memberCookie, "?source=remote-audit&level=warn")).json(), { logs: [memberWarning] });
    assert.deepEqual(await (await details("source=remote-audit")).json(), { logs: [
      { ...memberInfo, detail: { message: "The remote device operation completed." } },
      { ...memberWarning, detail: { message: "The remote device operation was denied." } },
      { ...memberError, detail: { message: "The remote device operation failed. Raw device output is not shown." } },
    ] });
    assert.deepEqual(await (await read(memberCookie, "?source=remote-audit&level=error")).json(), { logs: [memberError] });
    assert.deepEqual(await (await read(memberCookie, "?source=remote-audit&level=info&userId=" + admin.id)).json(), {
      logs: [memberInfo],
    });
    assert.deepEqual(await (await read(memberCookie, "?source=remote-audit&level=info&since=" + (now + 8))).json(), {
      logs: [],
    });
    assert.deepEqual(await (await read(memberCookie, "?level=info&limit=1")).json(), { logs: [memberInfo] });
    assert.deepEqual(await (await read(adminCookie, "?source=remote-audit")).json(), {
      logs: [{ ts: now + 8, source: "remote-audit", level: "info" }, { ts: now + 7, source: "remote-audit", level: "error" }],
    });
    assert.deepEqual(await (await read(memberCookie, "?level=warn&limit=2")).json(), {
      logs: [memberWarning, { ts: now + 3, source: "system", level: "warn" }],
    });

    await upsertUpdateHistoryEntry({
      jobId: "synthetic-job", status: "failed", startedAt: iso(now - 1), finishedAt: iso(now + 7),
      fromLabel: "synthetic origin", toLabel: "synthetic target",
      error: "synthetic host credential", logs: ["synthetic raw log"],
    });
    writeFileSync(path.join(root, "metis-package-diagnostics.json"), JSON.stringify({
      tag: "v1.2.3-secret", events: [
        ...Array.from({ length: 60 }, (_, i) => ({ time: iso(now - i), phase: "cleanup-123456", code: "unlisted code" })),
        { time: iso(now + 8), phase: "rolled-back", code: "HEALTH_CHECK_FAILED", message: "synthetic diagnostic credential" },
        { time: iso(now + 5), phase: "synthetic secret phase" },
        { time: iso(now - 8 * 86_400_000), phase: "download" },
        { time: iso(Date.now() + 60_000), phase: "activated" },
      ],
    }));
    assert.equal((await read(memberCookie, "?scope=host")).status, 403);
    const host = await read(adminCookie, "?scope=host&limit=999&since=1");
    assert.equal(host.headers.get("cache-control"), "private, no-store");
    const expectedHost = [
      { ts: now + 8, source: "package-updater", detail: "rolled-back", code: "HEALTH_CHECK_FAILED" },
      { ts: now + 7, source: "update-history", detail: "failed" },
    ];
    assert.deepEqual(await host.json(), { logs: [
      ...expectedHost,
      ...Array.from({ length: 48 }, (_, i) => ({ ts: now - i, source: "package-updater", detail: "cleanup" })),
    ] });
    assert.deepEqual(await (await read(adminCookie, "?scope=host&since=" + (now + 7))).json(), { logs: expectedHost });
    assert.deepEqual(await (await read(adminCookie, "?scope=host&limit=1")).json(), { logs: expectedHost.slice(0, 1) });
    db.prepare("UPDATE users SET is_admin = 0 WHERE id = ?").run(admin.id);
    assert.equal((await read(adminCookie, "?scope=host")).status, 403);
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()));

    getDatabase().close();
    rmSync(root, { recursive: true, force: true });
  }
});
