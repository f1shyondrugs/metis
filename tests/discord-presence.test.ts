import assert from "node:assert/strict";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { settingsOverviewSections, settingsSearchEntries, visibleSettingsSections } from "../features/settings/navigation/settings-navigation";
import { modelPresenceOptions } from "../shared/model-picker/model-label";
import type { ModelInfo } from "../shared/model-picker/model-types";

const data = mkdtempSync(path.join(tmpdir(), "metis-discord-"));
process.env.CHAT_DATA_DIR = data;
process.env.CHAT_DB_PATH = path.join(data, "chat.sqlite");
process.env.AI_CHAT_ROOT = data;
process.env.AGENT_CWD = data;
after(async () => {
  const { getDatabase } = await import("../server/db/sqlite");
  getDatabase().close();
  rmSync(data, { recursive: true, force: true });
});

test("only the desktop app lists the Discord page, and General keeps links last", () => {
  const ids = (desktop?: boolean) => settingsOverviewSections("general", false, desktop).map(item => item.id);
  assert.ok(!ids().includes("settings-discord"));
  assert.ok(!settingsSearchEntries(false).some(entry => entry.sectionId === "settings-discord"));
  assert.ok(ids(true).includes("settings-discord"));
  assert.ok(settingsSearchEntries(false, true).some(entry => entry.sectionId === "settings-discord"));
  assert.equal(ids(true).at(-1), "settings-links");
  assert.equal(visibleSettingsSections("general", false, true).length, visibleSettingsSections("general", false).length + 1);
});

test("thinking and Fast come from the selected model options and are empty when off", () => {
  const model = {
    id: "m", providerId: "claude-code", displayName: "Model",
    parameters: [
      { id: "effort", displayName: "Thinking", values: [{ value: "none", displayName: "Off" }, { value: "high", displayName: "High" }] },
      { id: "speed", displayName: "Speed", values: [{ value: "standard", displayName: "Standard" }, { value: "fast", displayName: "Fast" }] },
    ],
  } as unknown as ModelInfo;
  assert.deepEqual(modelPresenceOptions(model, [{ id: "effort", value: "high" }, { id: "speed", value: "fast" }]), { thinking: "High", fast: true });
  assert.deepEqual(modelPresenceOptions(model, [{ id: "effort", value: "none" }, { id: "speed", value: "standard" }]), { thinking: "", fast: false });
});

test("a chat report carries model, thinking level and Fast, and names nothing until the model is known", async () => {
  const { discordPresenceContext } = await import("../features/devices/use-discord-presence");
  const model = {
    id: "claude-code:opus", providerId: "claude-code", displayName: "Claude Opus",
    parameters: [
      { id: "effort", displayName: "Thinking", values: [{ value: "high", displayName: "High" }] },
      { id: "fast", displayName: "Fast", values: [{ value: "false", displayName: "Off" }, { value: "true", displayName: "On" }] },
    ],
  } as unknown as ModelInfo;
  assert.deepEqual(discordPresenceContext("chat", model, [{ id: "effort", value: "high" }, { id: "fast", value: "true" }]),
    { view: "chat", provider: "claude-code", model: "Claude Opus", thinking: "High", fast: true });
  assert.deepEqual(discordPresenceContext("chat", undefined, [{ id: "fast", value: "true" }]),
    { view: "chat", provider: "", model: "", thinking: "", fast: false });
});

test("presence images exist for every section and provider the desktop app can name", () => {
  for (const name of ["logo",
    ...["chat", "notes", "calendar", "automations", "project", "assistant", "background", "sleep"].map(item => `section-${item}`),
    ...["anthropic", "gemini", "antigravity", "cursor", "openrouter", "ollama", "xai", "openai", "codex", "google-cloud", "grok"].map(item => `provider-${item}`)]) {
    assert.ok(existsSync(path.join(process.cwd(), "public/discord/v2", `${name}.png`)), name);
  }
});

test("stats require a session, count only the caller and split tokens by period", async () => {
  const auth = await import("../server/auth/auth");
  const route = await import("../app/api/discord-presence-stats/route");
  const { recordAccountUsage } = await import("../server/account/account-usage");
  const { getDatabase } = await import("../server/db/sqlite");
  const { discordDayStart, discordPresenceStats } = await import("../server/account/discord-presence-stats");
  const owner = auth.createUser("discord-owner", "synthetic-password-123");
  const other = auth.createUser("discord-other", "synthetic-password-123");
  const token = auth.authenticateUser("discord-owner", "synthetic-password-123")!.token;

  const now = Date.now();
  const record = (user: string, id: string, ago: number, tokens: number) => recordAccountUsage(user, {
    id, role: "assistant", runMetadata: { inputTokens: tokens, outputTokens: 0, completedAt: new Date(now - ago).toISOString() },
  });
  const day = 86_400_000;
  record(owner.id, "now", 1000, 1);
  record(owner.id, "week", 3 * day, 10);
  record(owner.id, "month", 20 * day, 100);
  record(owner.id, "old", 40 * day, 1000);
  record(other.id, "theirs", 1000, 5000);

  const db = getDatabase();
  db.exec("PRAGMA foreign_keys=OFF");
  const job = db.prepare("INSERT INTO jobs(id,chat_id,user_id,data,status,updated_at) VALUES(?,?,?,?,?,?)");
  for (const [id, user, status] of [["a", owner.id, "running"], ["b", owner.id, "running"], ["c", owner.id, "queued"], ["d", other.id, "running"]]) {
    job.run(id, "chat", user, "{}", status, new Date(now).toISOString());
  }

  assert.deepEqual(discordPresenceStats(owner.id, now - 60_000, now), { runningAgents: 2, tokensToday: 1, tokensWeek: 11, tokensMonth: 111 });
  assert.equal(discordDayStart(String(now - 1000), now), now - 1000);
  for (const bad of [null, "", "abc", String(now + 1000), String(now - 3 * day)]) {
    assert.equal(discordDayStart(bad, now), now - (now % day));
  }

  const url = "http://localhost/api/discord-presence-stats";
  assert.equal((await route.GET(new Request(url))).status, 401);
  const response = await route.GET(new Request(url, { headers: { cookie: "ai_chat_auth=" + token } }));
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(await response.json()).sort(), ["runningAgents", "tokensMonth", "tokensToday", "tokensWeek"]);
});
