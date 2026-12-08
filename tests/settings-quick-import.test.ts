import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { projectMcpConfig, quickImportSchema } from "../shared/contracts/quick-import";

test("provider import sends only the previewed fields, with no headers, environment or login URL data", () => {
  const values = projectMcpConfig({ mcpServers: {
    docs: { type: "http", url: "https://docs.example.invalid/mcp", headers: { Authorization: "fixture-secret" } },
    local: { command: "node", args: ["./mcp.js"], env: { KEY: "fixture-secret" } },
    embedded: { url: "https://name:fixture-secret@docs.example.invalid/mcp" },
    query: { url: "https://docs.example.invalid/mcp?token=fixture-secret" },
    wrong: { url: "http://docs.example.invalid/mcp" },
  } });
  assert.deepEqual(values, { skipped: 3, mcp: [
    { name: "docs", kind: "remote", url: "https://docs.example.invalid/mcp" },
    { name: "local", kind: "stdio", command: "node", args: ["./mcp.js"] },
  ] });
  assert.equal(quickImportSchema.safeParse({ format: "metis-quick-import-v1", skills: [],
    mcp: [{ ...values!.mcp[0], headers: { authorization: "fixture" } }],
  }).success, false);
});

test("HTTP import checks origin and host privileges, preserves complete personal packages and stores disabled MCPs only once", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "metis-quick-import-"));
  const state = path.join(root, "mcp");
  mkdirSync(state);
  const registry = path.join(state, "registry.json");
  writeFileSync(registry, '{"servers":[]}');
  Object.assign(process.env, {
    AI_CHAT_ROOT: root, AI_CHAT_SKILL_ROOT: root, AI_CHAT_MCP_STATE_DIR: state,
    CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
    AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1", CHAT_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
    METIS_AI_BOOTSTRAP_PASSWORD: "",
  });
  try {
    const { CHAT_COOKIE, createUser, createUserSession } = await import("../server/auth/auth");
    const { getDatabase } = await import("../server/db/sqlite");
    const { personalSkills } = await import("../server/skills/personal-skills");
    const { POST } = await import("../app/api/settings/quick-import/route");
    const admin = createUser("quick-import-admin", "test-password");
    const member = createUser("quick-import-member", "test-password");
    getDatabase().prepare("UPDATE users SET is_admin = CASE WHEN id = ? THEN 1 ELSE 0 END").run(admin.id);
    const cookie = (id: string) => CHAT_COOKIE + "=" + createUserSession(id).token;
    const origin = "http://fixture.invalid";
    const send = (body: { mcp: unknown[]; skills: unknown[] }, session?: string, from = origin) => POST(new Request(origin + "/api/settings/quick-import", {
      method: "POST", headers: { "content-type": "application/json", origin: from, ...(session ? { cookie: session } : {}) },
      body: JSON.stringify({ format: "metis-quick-import-v1", ...body }),
    }));
    const skill = { id: "fixture-skill", files: [
      { path: "SKILL.md", content: "# Fixture", encoding: "utf8" },
      { path: "references/example.md", content: "Demo", encoding: "utf8" },
      { path: "assets/example.bin", content: "AAEC", encoding: "base64" },
    ] };
    const mcp = { name: "fixture", kind: "stdio", command: "nonexistent-local-fixture", args: ["--demo"] };
    assert.equal((await send({ skills: [skill], mcp: [] })).status, 401);
    const memberCookie = cookie(member.id);
    const adminCookie = cookie(admin.id);
    assert.equal((await send({ skills: [skill], mcp: [] }, memberCookie, "http://untrusted.invalid")).status, 403);
    assert.equal((await send({ skills: [skill], mcp: [mcp] }, memberCookie)).status, 403);
    const unsafe = { ...skill, files: [...skill.files, { path: "../outside", content: "x", encoding: "utf8" }] };
    assert.equal((await send({ skills: [unsafe], mcp: [] }, memberCookie)).status, 400);
    assert.deepEqual(personalSkills(member.id), []);
    const output = await send({ skills: [skill], mcp: [] }, memberCookie);
    assert.equal(output.status, 200);
    assert.deepEqual(await output.json(), { result: [{ kind: "skill", name: skill.id, status: "saved" }] });
    const [saved] = personalSkills(member.id);
    assert.deepEqual([...readFileSync(path.join(path.dirname(saved.skillPath), "assets/example.bin"))], [0, 1, 2]);
    assert.deepEqual(personalSkills(admin.id), []);
    assert.deepEqual(await (await send({ skills: [skill], mcp: [] }, memberCookie)).json(),
      { result: [{ kind: "skill", name: skill.id, status: "exists" }] });
    assert.deepEqual(await (await send({ skills: [], mcp: [mcp] }, adminCookie)).json(),
      { result: [{ kind: "mcp", name: mcp.name, status: "saved" }] });
    const loaded = () => (JSON.parse(readFileSync(registry, "utf8")).servers as Array<Record<string, unknown>>)
      .filter(entry => entry.ownerId === admin.id && entry.name === mcp.name);
    assert.equal(loaded().length, 1);
    assert.equal(loaded()[0].enabled, false);
    assert.equal(loaded()[0].ownerId, admin.id);
    assert.equal(Object.hasOwn(loaded()[0], "create_only"), false);
    assert.deepEqual(await (await send({ skills: [], mcp: [{ ...mcp, command: "different" }] }, adminCookie)).json(),
      { result: [{ kind: "mcp", name: mcp.name, status: "exists" }] });
    assert.equal(loaded()[0].command, mcp.command);
  } finally { rmSync(root, { force: true, recursive: true }); }
});
