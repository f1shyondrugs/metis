import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("Gauntlet is absent in the authenticated mode catalog and its ID cannot be recreated", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "metis-modes-"));
  Object.assign(process.env, {
    AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
    AGENT_CWD: root, CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
  });
  const [auth, db, sqlite, api, modes] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"),
    import("../app/api/modes/route"), import("../shared/contracts/modes"),
  ]);
  t.after(() => { sqlite.getDatabase().close(); rmSync(root, { recursive: true, force: true }); });
  const { id } = auth.createUser("retired-mode-fixture", "synthetic-password");
  const token = auth.createUserSession(id).token;
  const old = { id: "gauntlet", name: "Old catalog shadow", description: "", icon: "bot", instructions: "", allowedCategories: ["read"] as const };
  const existing = { ...old, allowedCategories: [...old.allowedCategories] };
  db.saveGlobalModelSettings({ ...db.getGlobalModelSettings(id), customModes: [existing] }, id);
  const oldChat = db.createChat("Saved chat", undefined, id);
  db.updateChat(oldChat.id, { sessionState: { modeId: "gauntlet", goal: "Keep my goal" } }, id);
  const href = "http://localhost/api/modes";
  const request = (body?: unknown) => new Request(href, { method: body === undefined ? "GET" : "POST",
    headers: { cookie: auth.CHAT_COOKIE + "=" + token, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  assert.equal((await api.GET(new Request(href))).status, 401);
  const catalog = await (await api.GET(request())).json();
  assert.deepEqual(catalog.modes.map((mode: {id: string}) => mode.id), ["agent", "deep-research", "plan", "orchestrator", "ask"]);
  for (const id of ["gauntlet", " Gauntlet "]) assert.equal((await api.POST(request({ ...existing, id }))).status, 400);
  assert.deepEqual(db.getGlobalModelSettings(id).customModes, [existing]);
  const saved = db.getChat(oldChat.id, id)?.sessionState;
  assert.equal(saved?.modeId, "gauntlet");
  assert.equal(saved?.goal, "Keep my goal");
  assert.equal(modes.modeById(saved?.modeId, db.getGlobalModelSettings(id).customModes).id, "agent");
  assert.equal((await api.POST(request({ ...existing, id: "custom-review" }))).status, 201);
});
