import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.join(import.meta.dirname, "..");

test("OS user fields remain editable in settings, not in admin-only first-run", () => {
  const field = readFileSync(path.join(root, "features/settings/sections/os-user-field.tsx"), "utf8");
  const panel = readFileSync(path.join(root, "features/settings/sections/admin-users-panel.tsx"), "utf8");
  const wizard = readFileSync(path.join(root, "features/onboarding/setup-wizard.tsx"), "utf8");
  const config = readFileSync(path.join(root, "server/runtime/config.ts"), "utf8");
  assert.match(field, /datalist/);
  assert.match(field, /Select or type an OS user/);
  assert.match(panel, /os-user-field/);
  assert.doesNotMatch(wizard, /os-user-field|OsUserField/);
  assert.match(config, /allowRootAgents: booleanEnv\("AI_CHAT_ALLOW_ROOT_AGENTS", true\)/);
});
