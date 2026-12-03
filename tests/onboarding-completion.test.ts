import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("completion is monotonic across authenticated sessions and isolated by account", async () => {
  const root = mkdtempSync(join(tmpdir(), "metis-onboarding-completion-"));
  process.env.CHAT_DATA_DIR = root;
  process.env.CHAT_DB_PATH = join(root, "test.sqlite");
  process.env.AI_CHAT_ROOT = root;
  process.env.AGENT_CWD = root;
  try {
    const { getDatabase } = await import("../server/db/sqlite");
    const { createUserSession } = await import("../server/auth/auth");
    const { GET, PUT } = await import("../app/api/onboarding/completion/route");
    const db = getDatabase();
    for (const id of ["fixture-a", "fixture-b"]) {
      db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, '', ?)")
        .run(id, id, new Date().toISOString());
    }
    const browser = createUserSession("fixture-a").token;
    const desktop = createUserSession("fixture-a").token;
    const other = createUserSession("fixture-b").token;
    assert.notEqual(browser, desktop);
    db.prepare("INSERT INTO settings (key, owner_id, data) VALUES ('global:fixture-a', 'fixture-a', ?)")
      .run('{"draftInput":"keep this"}');

    const readSettings = () => db.prepare("SELECT key, owner_id, data FROM settings ORDER BY key").all()
      .map(row => ({ ...row }));
    const originalSettings = readSettings();

    const request = (method: string, token?: string, expected?: string, body?: string) =>
      new Request("https://fixture.invalid/api/onboarding/completion", {
        method, body,
        headers: {
          ...(token ? { cookie: "ai_chat_auth=" + token } : {}),
          ...(expected ? { "X-Metis-Onboarding-Account": expected } : {}),
        },
      });
    for (const [method, handle] of [["GET", GET], ["PUT", PUT]] as const) {
      assert.equal((await handle(request(method))).status, 401);
      assert.equal((await handle(request(method, other, "fixture-a"))).status, 403);
      assert.equal((await handle(request(method, browser))).status, 403);
    }

    for (const token of [browser, desktop]) {
      const response = await GET(request("GET", token, "fixture-a"));
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(await response.json(), { completed: false });
    }
    assert.deepEqual(await (await PUT(request("PUT", browser, "fixture-a"))).json(), { completed: true });
    assert.deepEqual(await (await GET(request("GET", desktop, "fixture-a"))).json(), { completed: true });
    assert.deepEqual(await (await PUT(request("PUT", desktop, "fixture-a", '{"completed":false,"ownerId":"fixture-b"}'))).json(), { completed: true });
    assert.deepEqual(await (await GET(request("GET", other, "fixture-b"))).json(), { completed: false });
    assert.deepEqual(readSettings(), [
      { key: "client-onboarding:v1:fixture-a", owner_id: "fixture-a", data: "true" },
      ...originalSettings,
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
