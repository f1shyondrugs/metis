import assert from "node:assert/strict";
import test from "node:test";
import { projectServiceJournal, serviceUnits } from "../server/settings/settings-service-journal";

test("journal exposes only allowlisted units, bounded timestamps and fixed severity, not log messages", () => {
  const units = serviceUnits("metis-test.service");
  assert.deepEqual([...units.keys()], ["metis-test.service", "metis-test-worker.service", "metis-test-mcp.service"]);
  assert.equal(serviceUnits("--unit=*").size, 0);
  const row = (ts: number, unit: string, priority: string) => JSON.stringify({
    __REALTIME_TIMESTAMP: String(ts * 1000), _SYSTEMD_UNIT: unit, PRIORITY: priority,
    MESSAGE: "private-message", _CMDLINE: "private-command",
  });
  const result = projectServiceJournal([
    row(100, "metis-test-mcp.service", "4"),
    row(200, "metis-test-worker.service", "3"),
    row(300, "metis-test.service", "6"),
    row(301, "metis-test.service", "2"),
    row(1, "metis-test.service", "2"),
    row(100, "system-other.service", "4"),
    row(100, "metis-test.service", "bad"),
    "invalid",
  ].join("\n"), units, 100, 300);
  assert.deepEqual(result, [
    { ts: 300, source: "service-journal", service: "web", detail: "info" },
    { ts: 200, source: "service-journal", service: "worker", detail: "error" },
    { ts: 100, source: "service-journal", service: "gateway", detail: "warn" },
  ]);
  assert.equal(projectServiceJournal(Array(70).fill(row(100, "metis-test.service", "5")).join("\n"), units, 100, 300).length, 50);
});
