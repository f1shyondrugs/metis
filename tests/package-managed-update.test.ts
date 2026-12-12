import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { externalUpdateBlock, PACKAGE_UPDATE_UNSUPPORTED } from "../shared/contracts/package-managed";

test("in-app updates stay enabled on a normal installation", () => {
  assert.equal(externalUpdateBlock({}), null);
  assert.equal(externalUpdateBlock({ METIS_UPDATE_MANAGED_BY: "" }), null);
  assert.equal(externalUpdateBlock({ METIS_UPDATE_MANAGED_BY: "something-else" }), null);
});

test("a pacman-managed installation refuses in-app updates without a container command", () => {
  const block = externalUpdateBlock({ METIS_UPDATE_MANAGED_BY: "pacman" });
  assert.equal(block?.status, "package");
  assert.equal(block?.code, PACKAGE_UPDATE_UNSUPPORTED.code);
  assert.equal(block?.command, undefined);
});

test("the container runtime keeps its own update block", () => {
  assert.equal(externalUpdateBlock({ METIS_RUNTIME: "docker", METIS_UPDATE_MANAGED_BY: "pacman" })?.status, "container");
});

test("a pacman-managed installation never starts an update, not even a scheduled one", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "metis-package-update-"));
  Object.assign(process.env, {
    AI_CHAT_ROOT: root,
    AI_CHAT_INSTALL_DIR: root,
    CHAT_DATA_DIR: root,
    CHAT_DB_PATH: path.join(root, "chat.sqlite"),
    AI_CHAT_MCP_STATE_DIR: path.join(root, "mcp-state"),
    METIS_UPDATE_MANAGED_BY: "pacman",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { runUpdateScheduleTick, saveUpdateSchedule } = await import("../server/updates/update-schedule");
  const { startInstallerUpdateJob } = await import("../server/updates/update-job");

  // An enabled schedule that is due right now would start a job on a normal installation.
  const now = new Date("2026-11-15T02:15:00Z");
  saveUpdateSchedule({ enabled: true, time: "02:15", timezone: "UTC", lastRunKey: "" });
  let started = 0;
  const outcome = await runUpdateScheduleTick({
    now: () => now,
    startInstallerUpdateJob: async () => {
      started += 1;
      throw new Error("must not start");
    },
  });
  assert.equal(outcome, "disabled");
  assert.equal(started, 0);

  await assert.rejects(
    startInstallerUpdateJob({} as Parameters<typeof startInstallerUpdateJob>[0]),
    { message: PACKAGE_UPDATE_UNSUPPORTED.message },
  );
});
