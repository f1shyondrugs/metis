import assert from "node:assert/strict";
import test from "node:test";
import { claudeEnrollment } from "../server/providers/claude-code/enrollment-preflight";

test("configured external hand-off and managed broker are distinct; neither starts a session", async () => {
  const req = new Request("https://metis.fixture.invalid/api/providers");
  const ready = () => undefined;
  process.env.METIS_CLAUDE_CLI_SIGN_IN_URL = "https://portal.fixture.invalid/enroll";
  delete process.env.METIS_CLAUDE_CLI_ENROLL_SOCKET;
  assert.deepEqual(await claudeEnrollment(req, "fixture", ready), {
    available: true, url: "https://portal.fixture.invalid/enroll?connection=fixture",
  });
  process.env.METIS_CLAUDE_CLI_ENROLL_SOCKET = "invalid";
  assert.equal((await claudeEnrollment(req, "", ready)).available, false);
  process.env.METIS_CLAUDE_CLI_ENROLL_SOCKET = "/run/fixture.sock";
  process.env.METIS_CLAUDE_CLI_SIGN_IN_URL = "https://portal.fixture.invalid";
  assert.equal((await claudeEnrollment(req, "", ready, async () => false)).available, false);
  assert.deepEqual(await claudeEnrollment(req, "", ready, async () => true), {
    available: true, managed: { socket: "/run/fixture.sock", origin: "https://portal.fixture.invalid" },
  });
  process.env.AI_CHAT_PUBLIC_URL = process.env.METIS_CLAUDE_CLI_SIGN_IN_URL;
  assert.equal((await claudeEnrollment(req, "", ready, async () => true)).available, false);
});
