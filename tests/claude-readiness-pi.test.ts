import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(tmpdir(), "metis-claude-readiness-pi-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root,
  AI_CHAT_ROOT: process.cwd(),
  MCP_BEARER_TOKEN: "fixture-only",
  AI_CHAT_SERVICE_NAME: "fixture",
});
for (const name of ["METIS_CLAUDE_CLI_SIGN_IN_URL", "METIS_CLAUDE_CLI_ENROLL_SOCKET", "METIS_CLAUDE_CODE_CLI"]) delete process.env[name];
after(() => rmSync(root, { force: true, recursive: true }));

type Probes = import("../server/providers/claude-code/readiness").ReadinessProbes;
type Report = import("../server/providers/claude-code/readiness").ReadinessReport;
type Info = import("../server/providers/claude-code/readiness").FileInfo;
type Run = Probes["run"];

const NOW = Date.UTC(2026, 11, 10);
const SERVICE = "fixture";
const SOCKET = `/run/metis-claude-${SERVICE}/control.sock`;
const BRIDGE = `/usr/local/lib/metis-claude-native/${SERVICE}/bridge.py`;
const CLI = "/usr/local/bin/claude";
const info = (kind: Info["kind"], extra: Partial<Info> = {}): Info => ({ kind, uid: 0, mode: 0o755, mtimeMs: NOW - 86_400_000 * 30, ...extra });
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "", timedOut: false });

const HOST_TOOLS = ["/usr/bin/uname", "/usr/bin/getconf", "/usr/bin/dpkg", "/usr/bin/timedatectl"];
const BASE_TOOLS = ["/usr/bin/bwrap", "/usr/bin/python3", "/usr/bin/curl", "/usr/bin/systemctl"];

// The runtime helper is only trusted below directories that root alone can change.
const INSTALL_DIRS = ["/", "/usr", "/usr/local", "/usr/local/lib", "/usr/local/lib/metis-claude-native", path.posix.dirname(BRIDGE)];

function preparedFiles(): Record<string, Info> {
  return {
    ...Object.fromEntries(INSTALL_DIRS.map((directory) => [directory, info("dir")])),
    "/run/systemd/system": info("dir"),
    [BRIDGE]: info("file", { mode: 0o644 }),
    [SOCKET]: info("socket", { uid: 1000, mode: 0o600 }),
    "/app/package.json": info("file", { mode: 0o644 }),
  };
}

type Facts = { machine?: string; longBit?: string; pageSize?: string; dpkg?: string; ntp?: string };

// Answers the fixed read-only host probes without touching the real system.
function hostRun(facts: Facts, fallback: Run = async () => ok()): Run {
  return async (file, args, timeoutMs) => {
    const line = `${file} ${args.join(" ")}`;
    if (line === "/usr/bin/uname -m" && facts.machine) return ok(`${facts.machine}\n`);
    if (line === "/usr/bin/getconf LONG_BIT" && facts.longBit) return ok(`${facts.longBit}\n`);
    if (line === "/usr/bin/getconf PAGESIZE" && facts.pageSize) return ok(`${facts.pageSize}\n`);
    if (line === "/usr/bin/dpkg --print-architecture" && facts.dpkg) return ok(`${facts.dpkg}\n`);
    if (line === "/usr/bin/timedatectl show -p NTPSynchronized --value" && facts.ntp) return ok(`${facts.ntp}\n`);
    return fallback(file, args, timeoutMs);
  };
}

function fakeProbes(overrides: Partial<Probes> & { files?: Record<string, Info>; executables?: string[]; texts?: Record<string, string> } = {}): Probes {
  const { files = preparedFiles(), executables = [...BASE_TOOLS, ...HOST_TOOLS], texts = {}, ...rest } = overrides;
  return {
    platform: "linux",
    arch: "arm64",
    uid: 1000,
    env: { AI_CHAT_SERVICE_NAME: SERVICE },
    now: () => NOW,
    appRoot: "/app",
    dataDir: "/data",
    stat: (file) => files[file] ?? null,
    executable: (file) => executables.includes(file),
    writable: () => true,
    read: (file) => texts[file] ?? null,
    realpath: (file) => file,
    run: async () => ok(),
    preparedHealth: async () => ({ ok: true }),
    registry: async () => ({ ok: true, detail: "HTTP 200" }),
    ...rest,
  };
}

const load = () => import("../server/providers/claude-code/readiness");
const byId = (report: Report, id: string) => {
  const found = report.checks.find((entry) => entry.id === id);
  assert.ok(found, `check ${id} missing; have ${report.checks.map((entry) => entry.id).join(",")}`);
  return found;
};

test("a consistent 64-bit Raspberry Pi 5 reports its page size as information and stays ready", async () => {
  const { claudeReadiness } = await load();
  const report = await claudeReadiness(fakeProbes({ run: hostRun({ machine: "aarch64", longBit: "64", pageSize: "16384", dpkg: "arm64", ntp: "yes" }), texts: { "/sys/fs/cgroup/cgroup.controllers": "cpuset cpu io memory pids" } }));
  assert.equal(byId(report, "userland").ok, true);
  const page = byId(report, "pagesize");
  assert.equal(page.ok, true);
  assert.match(page.detail, /16 KiB kernel pages, the Raspberry Pi 5 default/);
  assert.match(page.detail, /kernel=kernel8\.img/);
  assert.equal(byId(report, "time-sync").ok, true);
  assert.equal(byId(report, "memory-cgroup").ok, true);
  assert.equal(report.ready, true);

  const small = await claudeReadiness(fakeProbes({ run: hostRun({ machine: "aarch64", longBit: "64", pageSize: "4096", dpkg: "arm64" }) }));
  assert.match(byId(small, "pagesize").detail, /4 KiB/);
  assert.doesNotMatch(byId(small, "pagesize").detail, /Raspberry Pi 5 default/);
});

test("a 32-bit userland on a 64-bit kernel blocks with the 64-bit image hint", async () => {
  const { claudeReadiness } = await load();
  for (const facts of [
    { machine: "aarch64", longBit: "32", dpkg: "armhf" },
    { machine: "aarch64", dpkg: "armhf" },
    { machine: "aarch64", longBit: "32" },
  ] satisfies Facts[]) {
    const report = await claudeReadiness(fakeProbes({ run: hostRun(facts) }));
    const check = byId(report, "userland");
    assert.equal(check.ok, false, JSON.stringify(facts));
    assert.match(check.detail, /32-bit userland on a 64-bit kernel; Metis and Claude Code need a 64-bit \(arm64\) Raspberry Pi OS image/);
    assert.ok(check.hint);
    assert.equal(report.ready, false);
  }
  // A 32-bit Node on a 64-bit kernel is the same contradiction.
  const node32 = await claudeReadiness(fakeProbes({ arch: "arm", run: hostRun({ machine: "aarch64" }) }));
  assert.equal(byId(node32, "userland").ok, false);
  // Without any 64-bit kernel evidence nothing contradicts.
  const native32 = await claudeReadiness(fakeProbes({ arch: "arm", run: hostRun({ machine: "armv7l", longBit: "32", dpkg: "armhf" }) }));
  assert.equal(byId(native32, "userland").ok, true);
});

test("missing host tools skip their Raspberry Pi facts instead of failing the report", async () => {
  const { claudeReadiness } = await load();
  const report = await claudeReadiness(fakeProbes({ executables: BASE_TOOLS, run: hostRun({ machine: "aarch64", longBit: "32" }) }));
  assert.equal(report.checks.some((entry) => entry.id === "pagesize"), false);
  assert.equal(report.checks.some((entry) => entry.id === "time-sync"), false);
  assert.equal(report.checks.some((entry) => entry.id === "memory-cgroup"), false);
  assert.equal(byId(report, "userland").ok, true);
  assert.equal(report.ready, true);
});

test("an unsynchronised clock and a missing memory cgroup are visible advisory warnings", async () => {
  const { claudeReadiness } = await load();
  const report = await claudeReadiness(fakeProbes({ run: hostRun({ machine: "aarch64", longBit: "64", ntp: "no" }), texts: { "/sys/fs/cgroup/cgroup.controllers": "cpuset cpu io pids" } }));
  const ntp = byId(report, "time-sync");
  assert.equal(ntp.ok, false);
  assert.match(ntp.hint ?? "", /timedatectl set-ntp true/);
  const cgroup = byId(report, "memory-cgroup");
  assert.equal(cgroup.ok, false);
  assert.match(cgroup.hint ?? "", /cgroup_enable=memory/);
  assert.match(cgroup.hint ?? "", /\/boot\/firmware\/cmdline\.txt/);
  assert.match(cgroup.detail, /MemoryMax/);
  assert.equal(report.ready, true, "advisory warnings must not make the runtime unready");
});

test("a system clock far behind the running build fails with the NTP and RTC battery hint", async () => {
  const { claudeReadiness } = await load();
  const manifest = { "/app/release-manifest.json": JSON.stringify({ builtAt: new Date(NOW - 3_600_000).toISOString() }) };
  const behind = await claudeReadiness(fakeProbes({ now: () => NOW - 90 * 86_400_000, texts: manifest }));
  const clock = byId(behind, "clock");
  assert.equal(clock.ok, false);
  assert.match(clock.detail, /System clock is behind this build/);
  assert.match(clock.hint ?? "", /RTC battery/);
  assert.equal(behind.ready, false);
  // Within one day of the build is fine; so is a correct clock.
  assert.equal(byId(await claudeReadiness(fakeProbes({ now: () => NOW - 3_600_000 * 5, texts: manifest })), "clock").ok, true);
  assert.equal(byId(await claudeReadiness(fakeProbes({ texts: manifest })), "clock").ok, true);
});

test("missing packages get the install command for the detected distribution", async () => {
  const { claudeReadiness } = await load();
  const cases: Array<{ os: string; expect: RegExp }> = [
    { os: "ID=raspbian\nID_LIKE=debian", expect: /sudo apt install/ },
    { os: "ID=debian", expect: /sudo apt install/ },
    { os: "ID=ubuntu\nID_LIKE=debian", expect: /sudo apt install/ },
    { os: "ID=fedora", expect: /sudo dnf install/ },
    { os: 'ID="rocky"\nID_LIKE="rhel centos fedora"', expect: /dnf install/ },
    { os: "ID=arch", expect: /pacman -S --needed/ },
    { os: "ID=plan9", expect: /package manager/ },
  ];
  for (const entry of cases) {
    const report = await claudeReadiness(fakeProbes({ executables: ["/usr/bin/systemctl"], texts: { "/etc/os-release": entry.os } }));
    for (const id of ["bwrap", "python3", "curl"]) {
      const hint = byId(report, id).hint ?? "";
      assert.match(hint, entry.expect, `${entry.os} ${id}: ${hint}`);
      assert.match(hint, id === "bwrap" ? /bubblewrap/ : /python3|curl|python\b/, `${entry.os} ${id} names its package: ${hint}`);
    }
  }
  const arch = await claudeReadiness(fakeProbes({ executables: ["/usr/bin/systemctl"], texts: { "/etc/os-release": "ID=arch" } }));
  assert.match(byId(arch, "python3").hint ?? "", /pacman -S --needed [^`]*\bpython\b/);
});

function externalProbes(cliRun: Run, facts: Facts = { machine: "aarch64", longBit: "64", pageSize: "16384" }): Probes {
  return fakeProbes({
    env: { METIS_CLAUDE_CODE_CLI: CLI, METIS_NATIVE_ISOLATION: "1", METIS_CLAUDE_CLI_SIGN_IN_URL: "https://claude.fixture.invalid/" },
    files: { [CLI]: info("file", { mode: 0o755 }), "/app/package.json": info("file") },
    executables: ["/usr/bin/bwrap", CLI, ...HOST_TOOLS],
    run: hostRun(facts, async (file, args, timeoutMs) => (file === CLI ? cliRun(file, args, timeoutMs) : ok())),
  });
}

test("a CLI start that dies on a signal or loader error names the cause and the fix", async () => {
  const { claudeReadiness } = await load();
  const cases: Array<{ name: string; result: Awaited<ReturnType<Run>> & { signal?: string; error?: string }; summary: RegExp; page16k: boolean }> = [
    { name: "SIGILL", result: { code: null, stdout: "", stderr: "", timedOut: false, signal: "SIGILL" }, summary: /illegal instruction/i, page16k: true },
    { name: "SIGSEGV", result: { code: null, stdout: "", stderr: "", timedOut: false, signal: "SIGSEGV" }, summary: /memory fault \(SIGSEGV\)/, page16k: true },
    { name: "SIGBUS", result: { code: null, stdout: "", stderr: "", timedOut: false, signal: "SIGBUS" }, summary: /memory fault \(SIGBUS\)/, page16k: true },
    { name: "SIGABRT", result: { code: null, stdout: "", stderr: "", timedOut: false, signal: "SIGABRT" }, summary: /aborted itself \(SIGABRT\)/, page16k: true },
    { name: "alignment", result: { code: 127, stdout: "", stderr: "claude: ELF load command address not page-aligned", timedOut: false }, summary: /memory page size/, page16k: true },
    { name: "page size", result: { code: 1, stdout: "", stderr: "Unsupported system page size", timedOut: false }, summary: /memory page size/, page16k: true },
    { name: "wrong format", result: { code: 126, stdout: "", stderr: "cannot execute binary file: Exec format error", timedOut: false }, summary: /wrong architecture or format/, page16k: false },
    { name: "ENOEXEC", result: { code: null, stdout: "", stderr: "", timedOut: false, error: "ENOEXEC" }, summary: /wrong architecture or format/, page16k: false },
    { name: "missing loader", result: { code: 127, stdout: "", stderr: "bash: required file not found", timedOut: false }, summary: /program loader/, page16k: false },
    { name: "glibc", result: { code: 1, stdout: "", stderr: "claude: /lib/aarch64-linux-gnu/libc.so.6: version `GLIBC_2.35' not found", timedOut: false }, summary: /glibc is older/, page16k: false },
    { name: "EACCES", result: { code: null, stdout: "", stderr: "", timedOut: false, error: "EACCES" }, summary: /not executable by the Metis service account/, page16k: false },
  ];
  for (const entry of cases) {
    const report = await claudeReadiness(externalProbes(async () => entry.result));
    const check = byId(report, "cli-version");
    assert.equal(check.ok, false, entry.name);
    assert.match(check.detail, entry.summary, `${entry.name}: ${check.detail}`);
    const hint = check.hint ?? "";
    assert.ok(hint.length > 0, entry.name);
    assert.equal(/kernel=kernel8\.img/.test(hint), entry.page16k, `${entry.name}: ${hint}`);
  }
  // On a 4 KiB kernel the page-size hint is not offered for a plain crash.
  const small = await claudeReadiness(externalProbes(async () => ({ code: null, stdout: "", stderr: "", timedOut: false, signal: "SIGSEGV" }), { machine: "aarch64", longBit: "64", pageSize: "4096" }));
  assert.doesNotMatch(byId(small, "cli-version").hint ?? "", /kernel8\.img/);
});

test("a prepared runtime health failure carries the classified cause and the 4 KiB kernel hint", async () => {
  const { claudeReadiness } = await load();
  const facts = { machine: "aarch64", longBit: "64", pageSize: "16384" };
  const aligned = await claudeReadiness(fakeProbes({
    run: hostRun(facts),
    preparedHealth: async () => ({ ok: false, cause: "bridge-failed", detail: "The runtime refused the health check.", exitCode: 1, stderr: "ELF load command address not page-aligned" }),
  }));
  const health = byId(aligned, "health");
  assert.equal(health.ok, false);
  assert.match(health.detail, /memory page size/);
  assert.match(health.hint ?? "", /kernel=kernel8\.img/);
  assert.equal(aligned.ready, false);

  const plain = await claudeReadiness(fakeProbes({
    run: hostRun(facts),
    preparedHealth: async () => ({ ok: false, cause: "bridge-failed", detail: "The runtime refused the health check.", exitCode: 1, stderr: "bwrap: denied" }),
  }));
  assert.doesNotMatch(byId(plain, "health").hint ?? "", /kernel8\.img/);
});
