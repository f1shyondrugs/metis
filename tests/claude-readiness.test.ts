import assert from "node:assert/strict";
import cp from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(tmpdir(), "metis-claude-readiness-"));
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

const NOW = Date.UTC(2026, 11, 10);
const SERVICE = "fixture";
const SOCKET = `/run/metis-claude-${SERVICE}/control.sock`;
const BRIDGE = `/usr/local/lib/metis-claude-native/${SERVICE}/bridge.py`;
const HEALTHY = { ok: true } as const;
const info = (kind: Info["kind"], extra: Partial<Info> = {}): Info => ({ kind, uid: 0, mode: 0o755, mtimeMs: NOW - 86_400_000 * 30, ...extra });

// A healthy, fully prepared Linux host. Every test overrides only what it breaks.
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

function fakeProbes(overrides: Partial<Probes> & { files?: Record<string, Info>; executables?: string[]; texts?: Record<string, string> } = {}): Probes {
  const { files = preparedFiles(), executables = ["/usr/bin/bwrap", "/usr/bin/python3", "/usr/bin/curl", "/usr/bin/systemctl"], texts = {}, ...rest } = overrides;
  return {
    platform: "linux",
    arch: "x64",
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
    run: async () => ({ code: 0, stdout: "", stderr: "", timedOut: false }),
    preparedHealth: async () => HEALTHY,
    registry: async () => ({ ok: true, detail: "HTTP 200" }),
    ...rest,
  };
}

async function load() {
  return import("../server/providers/claude-code/readiness");
}

const byId = (report: Report, id: string) => {
  const found = report.checks.find((entry) => entry.id === id);
  assert.ok(found, `check ${id} missing; have ${report.checks.map((entry) => entry.id).join(",")}`);
  return found;
};

test("healthy prepared host passes every check and reports ready", async () => {
  const { claudeReadiness, failedReadinessChecks } = await load();
  const report = await claudeReadiness(fakeProbes());
  assert.equal(report.mode, "prepared");
  assert.equal(report.ready, true, JSON.stringify(report.checks.filter((entry) => !entry.ok)));
  assert.deepEqual(failedReadinessChecks(report), []);
  for (const id of ["platform", "arch", "libc", "service-name", "systemd", "bwrap", "userns", "python3", "curl", "bridge", "socket", "health", "data-dir"]) {
    assert.equal(byId(report, id).ok, true, id);
  }
  assert.equal(report.generatedAt, new Date(NOW).toISOString());
  assert.ok(report.checks.every((entry) => entry.ok || entry.hint), "every failure needs a hint");
});

test("non-Linux hosts get a single unsupported check with an unambiguous message", async () => {
  const { claudeReadiness } = await load();
  for (const platform of ["darwin", "win32"]) {
    const report = await claudeReadiness(fakeProbes({ platform }));
    assert.equal(report.mode, "unsupported");
    assert.equal(report.ready, false);
    assert.equal(report.checks.length, 1);
    assert.equal(report.checks[0].id, "platform");
    assert.match(report.checks[0].detail, new RegExp(`Linux hosts only.*${platform}`));
    assert.ok(report.checks[0].hint);
  }
});

test("unsupported CPU architectures and musl-only systems fail with concrete reasons", async () => {
  const { claudeReadiness } = await load();
  const arm32 = await claudeReadiness(fakeProbes({ arch: "arm" }));
  assert.equal(byId(arm32, "arch").ok, false);
  assert.match(byId(arm32, "arch").detail, /x86_64 and aarch64 only/);
  assert.equal(arm32.ready, false);

  const arm64 = await claudeReadiness(fakeProbes({ arch: "arm64" }));
  assert.equal(byId(arm64, "arch").ok, true);
  assert.match(byId(arm64, "arch").detail, /aarch64/);

  const files = { ...preparedFiles(), "/lib/ld-musl-x86_64.so.1": info("file") };
  const musl = await claudeReadiness(fakeProbes({ files }));
  assert.equal(byId(musl, "libc").ok, false);
  assert.match(byId(musl, "libc").detail, /musl/i);

  const both = await claudeReadiness(fakeProbes({ files: { ...files, "/lib64/ld-linux-x86-64.so.2": info("file") } }));
  assert.equal(byId(both, "libc").ok, true, "a glibc loader next to musl (compat layer) must not fail");
});

test("missing systemd, python3 and curl each fail their own check with an install hint", async () => {
  const { claudeReadiness } = await load();
  const files = preparedFiles();
  delete files["/run/systemd/system"];
  const report = await claudeReadiness(fakeProbes({ files, executables: ["/usr/bin/bwrap"] }));
  assert.equal(byId(report, "systemd").ok, false);
  assert.match(byId(report, "systemd").hint ?? "", /systemd/);
  assert.equal(byId(report, "python3").ok, false);
  assert.match(byId(report, "python3").hint ?? "", /apt-get install -y python3/);
  assert.equal(byId(report, "curl").ok, false);
  assert.match(byId(report, "curl").hint ?? "", /apt-get install -y curl/);
  assert.equal(byId(report, "bwrap").ok, true);
  assert.equal(report.ready, false);
});

test("missing bubblewrap fails and skips the sandbox smoke test", async () => {
  const { claudeReadiness } = await load();
  let ran = 0;
  const report = await claudeReadiness(fakeProbes({
    executables: ["/usr/bin/python3", "/usr/bin/curl", "/usr/bin/systemctl"],
    run: async () => { ran += 1; return { code: 0, stdout: "", stderr: "", timedOut: false }; },
  }));
  assert.equal(byId(report, "bwrap").ok, false);
  assert.match(byId(report, "bwrap").hint ?? "", /apt-get install -y bubblewrap/);
  assert.equal(byId(report, "userns").ok, false);
  assert.match(byId(report, "userns").detail, /Skipped because the bwrap check failed/);
  assert.equal(ran, 0, "the smoke test must not run without bwrap");
});

test("userns smoke test runs the fixed bwrap command and explains AppArmor, sysctl and container causes", async () => {
  const { claudeReadiness } = await load();
  const calls: Array<{ file: string; args: string[]; timeoutMs: number }> = [];
  const failing = (stderr: string) => async (file: string, args: string[], timeoutMs: number) => {
    calls.push({ file, args, timeoutMs });
    return { code: 1, stdout: "", stderr, timedOut: false };
  };
  const sysctl = (max: string, restricted: string) => ({
    "/proc/sys/user/max_user_namespaces": `${max}\n`,
    "/proc/sys/kernel/apparmor_restrict_unprivileged_userns": `${restricted}\n`,
  });

  // The health check passes in these cases, so the userns failure is advisory; it must still be visible.
  const apparmor = await claudeReadiness(fakeProbes({ run: failing("bwrap: setting up uid map: Permission denied"), texts: sysctl("63000", "1") }));
  const userns = byId(apparmor, "userns");
  assert.equal(userns.ok, false);
  assert.equal(userns.advisory, true);
  assert.match(userns.detail, /uid map: Permission denied/);
  assert.match(userns.detail, /user\.max_user_namespaces=63000/);
  assert.match(userns.detail, /apparmor_restrict_unprivileged_userns=1/);
  assert.match(userns.hint ?? "", /AppArmor/);
  assert.match(userns.hint ?? "", /sysctl kernel\.apparmor_restrict_unprivileged_userns=0/);
  assert.equal(apparmor.ready, true, "an advisory failure must not make a healthy runtime unready");
  assert.deepEqual(calls[0], { file: "/usr/bin/bwrap", args: ["--unshare-user", "--ro-bind", "/", "/", "/bin/true"], timeoutMs: 5000 });

  const disabled = byId(await claudeReadiness(fakeProbes({ run: failing("bwrap: No permissions to create new namespace"), texts: sysctl("0", "0") })), "userns");
  assert.match(disabled.hint ?? "", /user\.max_user_namespaces=15000/);

  const container = byId(await claudeReadiness(fakeProbes({ run: failing("bwrap: clone failed"), texts: sysctl("63000", "0") })), "userns");
  assert.match(container.hint ?? "", /LXC, Docker, WSL1/);

  const unreadable = byId(await claudeReadiness(fakeProbes({ run: failing("") })), "userns");
  assert.match(unreadable.detail, /exit code 1/);
  assert.match(unreadable.detail, /user\.max_user_namespaces=n\/a/);

  const timedOut = byId(await claudeReadiness(fakeProbes({ run: async () => ({ code: null, stdout: "", stderr: "", timedOut: true }) })), "userns");
  assert.match(timedOut.detail, /timed out/);
  const noStart = byId(await claudeReadiness(fakeProbes({ run: async () => ({ code: null, stdout: "", stderr: "", timedOut: false, error: "spawn EACCES" }) })), "userns");
  assert.match(noStart.detail, /could not start \(spawn EACCES\)/);

  const asRoot = byId(await claudeReadiness(fakeProbes({ uid: 0 })), "userns");
  assert.match(asRoot.detail, /checked as root/);
});

test("userns failure stays blocking when the runtime health check also fails", async () => {
  const { claudeReadiness, failedReadinessChecks } = await load();
  const report = await claudeReadiness(fakeProbes({
    run: async () => ({ code: 1, stdout: "", stderr: "denied", timedOut: false }),
    preparedHealth: async () => ({ ok: false, cause: "bridge-failed", detail: "The bridge exited with code 125.", exitCode: 125 }),
  }));
  assert.equal(byId(report, "health").ok, false);
  assert.equal(report.ready, false);
  assert.ok(failedReadinessChecks(report).includes("health"));
});

test("runtime helper and control socket problems are named precisely", async () => {
  const { claudeReadiness } = await load();
  const noBridge = preparedFiles();
  delete noBridge[BRIDGE];
  const report = await claudeReadiness(fakeProbes({ files: noBridge }));
  assert.equal(byId(report, "bridge").ok, false);
  assert.match(byId(report, "bridge").detail, /bridge\.py is missing/);
  assert.match(byId(report, "bridge").hint ?? "", /metis-install\.sh --prepare-claude/);
  assert.match(byId(report, "health").detail, /Skipped because the bridge check failed/);

  const noSocket = preparedFiles();
  delete noSocket[SOCKET];
  const missing = byId(await claudeReadiness(fakeProbes({ files: noSocket })), "socket");
  assert.equal(missing.ok, false);
  assert.match(missing.detail, /control socket .*control\.sock is missing/);
  assert.match(missing.hint ?? "", /systemctl/);

  const notSocket = byId(await claudeReadiness(fakeProbes({ files: { ...preparedFiles(), [SOCKET]: info("file", { uid: 1000, mode: 0o600 }) } })), "socket");
  assert.match(notSocket.detail, /not a socket/);

  const wrongOwner = byId(await claudeReadiness(fakeProbes({ files: { ...preparedFiles(), [SOCKET]: info("socket", { uid: 1234, mode: 0o600 }) } })), "socket");
  assert.equal(wrongOwner.ok, false);
  assert.match(wrongOwner.detail, /owned by uid 1234.*runs as uid 1000/);

  const open = byId(await claudeReadiness(fakeProbes({ files: { ...preparedFiles(), [SOCKET]: info("socket", { uid: 1000, mode: 0o660 }) } })), "socket");
  assert.equal(open.ok, false);
  assert.match(open.detail, /mode 660/);

  const rootRun = byId(await claudeReadiness(fakeProbes({ uid: 0, files: { ...preparedFiles(), [SOCKET]: info("socket", { uid: 1234, mode: 0o600 }) } })), "socket");
  assert.equal(rootRun.ok, true, "root may talk to any socket owner");
});

test("health failures keep their cause, hint and sanitized runtime output", async () => {
  const { claudeReadiness } = await load();
  const run = async (health: Awaited<ReturnType<Probes["preparedHealth"]>>) => byId(await claudeReadiness(fakeProbes({ preparedHealth: async () => health })), "health");

  const timeout = await run({ ok: false, cause: "timeout", detail: "The runtime did not answer the health request within 4.5 seconds." });
  assert.equal(timeout.ok, false);
  assert.match(timeout.detail, /did not answer/);
  assert.match(timeout.hint ?? "", /systemctl status metis-claude-fixture\.socket/);
  assert.match(timeout.hint ?? "", /journalctl/);

  const spawn = await run({ ok: false, cause: "spawn-failed", detail: "Python could not be started." });
  assert.match(spawn.hint ?? "", /python3/);

  const bridge = await run({ ok: false, cause: "bridge-failed", detail: "The bridge exited with code 125.", exitCode: 125, stderr: "bwrap: Can't mount proc\tbad\u0007" });
  assert.match(bridge.detail, /code 125/);
  assert.match(bridge.detail, /Runtime said: bwrap: Can't mount proc bad/);
  assert.doesNotMatch(bridge.detail, /[\u0000-\u0008\u000b-\u001f]/);
  assert.match(bridge.hint ?? "", /--prepare-claude/);

  const secret = `sk-${"a1B2c3D4".repeat(8)}`;
  const leaky = await run({ ok: false, cause: "bridge-failed", detail: "bridge failed", stderr: `token ${secret} rejected` });
  assert.doesNotMatch(leaky.detail, new RegExp(secret));
  assert.match(leaky.detail, /\[redacted\]/);
});

test("an invalid service name skips every check that depends on it", async () => {
  const { claudeReadiness } = await load();
  const report = await claudeReadiness(fakeProbes({ env: { AI_CHAT_SERVICE_NAME: "bad name/../x" } }));
  assert.equal(byId(report, "service-name").ok, false);
  assert.match(byId(report, "service-name").detail, /not a valid service name/);
  for (const id of ["bridge", "socket", "health"]) {
    assert.equal(byId(report, id).ok, false, id);
    assert.match(byId(report, id).detail, /Skipped because the service-name check failed/);
  }
  const empty = byId(await claudeReadiness(fakeProbes({ env: { AI_CHAT_SERVICE_NAME: "   " } })), "service-name");
  assert.equal(empty.ok, false);
  assert.match(empty.detail, /empty/);
});

test("data directory, registry and clock checks", async () => {
  const { claudeReadiness } = await load();
  const dir = byId(await claudeReadiness(fakeProbes({ writable: () => false })), "data-dir");
  assert.equal(dir.ok, false);
  assert.match(dir.detail, /not writable.*uid 1000/);
  assert.match(dir.hint ?? "", /SELinux/);

  // The registry check exists only when the package ships a registry setting, and it never blocks readiness.
  const none = await claudeReadiness(fakeProbes());
  assert.equal(none.checks.some((entry) => entry.id === "registry"), false);

  const urls: string[] = [];
  const registryFile = "/app/scripts/claude-native-registry.txt";
  const reachable = await claudeReadiness(fakeProbes({
    texts: { [registryFile]: "https://registry.fixture.invalid/\n" },
    registry: async (url, timeoutMs) => { urls.push(`${url} ${timeoutMs}`); return { ok: true, detail: "HTTP 200" }; },
  }));
  assert.equal(byId(reachable, "registry").ok, true);
  assert.deepEqual(urls, ["https://registry.fixture.invalid/ 3000"]);

  const unreachable = await claudeReadiness(fakeProbes({
    texts: { [registryFile]: "https://registry.fixture.invalid/\n" },
    registry: async () => ({ ok: false, detail: "getaddrinfo ENOTFOUND" }),
  }));
  assert.equal(byId(unreachable, "registry").ok, false);
  assert.equal(byId(unreachable, "registry").advisory, true);
  assert.equal(unreachable.ready, true, "an unreachable registry only matters during installation");

  let probed = 0;
  const insecure = await claudeReadiness(fakeProbes({
    texts: { [registryFile]: "http://user:pw@registry.fixture.invalid/\n" },
    registry: async () => { probed += 1; return { ok: true, detail: "" }; },
  }));
  assert.equal(byId(insecure, "registry").ok, false);
  assert.equal(probed, 0, "credentials or plain HTTP registry settings are never contacted");

  const skewed = await claudeReadiness(fakeProbes({ now: () => NOW - 86_400_000 * 90 }));
  assert.equal(byId(skewed, "clock").ok, false);
  assert.match(byId(skewed, "clock").hint ?? "", /timedatectl/);
  assert.equal(byId(await claudeReadiness(fakeProbes()), "clock").ok, true);
});

test("external CLI mode validates the trusted path, owner, mode, version and isolation settings", async () => {
  const { claudeReadiness, MIN_CLAUDE_CLI_VERSION } = await load();
  assert.equal(MIN_CLAUDE_CLI_VERSION, "2.1.268");
  const cli = "/usr/local/bin/claude";
  const external = (overrides: Partial<Probes> & { files?: Record<string, Info> } = {}) => fakeProbes({
    env: { METIS_CLAUDE_CODE_CLI: cli, METIS_NATIVE_ISOLATION: "1", METIS_CLAUDE_CLI_SIGN_IN_URL: "https://claude.fixture.invalid/" },
    files: { [cli]: info("file", { mode: 0o755 }), "/app/package.json": info("file") },
    executables: ["/usr/bin/bwrap", cli],
    run: async (file) => file === cli ? { code: 0, stdout: "2.1.337 (Claude Code)\n", stderr: "", timedOut: false } : { code: 0, stdout: "", stderr: "", timedOut: false },
    ...overrides,
  });

  const good = await claudeReadiness(external());
  assert.equal(good.mode, "external");
  assert.equal(byId(good, "cli-path").ok, true);
  assert.equal(byId(good, "cli-version").ok, true);
  assert.equal(byId(good, "isolation").ok, true);
  assert.equal(byId(good, "account").ok, true);

  const old = byId(await claudeReadiness(external({ run: async () => ({ code: 0, stdout: "2.1.100\n", stderr: "", timedOut: false }) })), "cli-version");
  assert.equal(old.ok, false);
  assert.match(old.detail, /2\.1\.100 is older than the documented minimum 2\.1\.268/);

  const garbled = byId(await claudeReadiness(external({ run: async () => ({ code: 0, stdout: "hello\n", stderr: "", timedOut: false }) })), "cli-version");
  assert.match(garbled.detail, /no recognizable version/);
  const hung = byId(await claudeReadiness(external({ run: async () => ({ code: null, stdout: "", stderr: "", timedOut: true }) })), "cli-version");
  assert.match(hung.detail, /did not finish within 8 seconds/);
  const broken = byId(await claudeReadiness(external({ run: async () => ({ code: null, stdout: "", stderr: "", timedOut: false, error: "spawn ENOEXEC" }) })), "cli-version");
  assert.match(broken.detail, /could not run/);

  const userOwned = byId(await claudeReadiness(external({ files: { [cli]: info("file", { uid: 1000 }), "/app/package.json": info("file") } })), "cli-path");
  assert.equal(userOwned.ok, false);
  assert.match(userOwned.detail, /owned by uid 1000.*must be owned by root/);
  assert.match(userOwned.hint ?? "", /chown root:root \/usr\/local\/bin\/claude/);

  const writable = byId(await claudeReadiness(external({ files: { [cli]: info("file", { mode: 0o775 }), "/app/package.json": info("file") } })), "cli-path");
  assert.match(writable.detail, /writable by group or others/);
  assert.match(writable.hint ?? "", /chmod go-w/);

  const home = byId(await claudeReadiness(external({ env: { METIS_CLAUDE_CODE_CLI: "/home/dev/claude", METIS_NATIVE_ISOLATION: "1" }, realpath: (file) => file })), "cli-path");
  assert.match(home.detail, /outside \/usr/);

  const relative = byId(await claudeReadiness(external({ env: { METIS_CLAUDE_CODE_CLI: "claude", METIS_NATIVE_ISOLATION: "1" } })), "cli-path");
  assert.match(relative.detail, /absolute path/);
  const skippedVersion = await claudeReadiness(external({ env: { METIS_CLAUDE_CODE_CLI: "claude", METIS_NATIVE_ISOLATION: "1" } }));
  assert.match(byId(skippedVersion, "cli-version").detail, /Skipped because the cli-path check failed/);

  const noIsolation = byId(await claudeReadiness(external({ env: { METIS_CLAUDE_CODE_CLI: cli } })), "isolation");
  assert.equal(noIsolation.ok, false);
  assert.match(noIsolation.detail, /METIS_NATIVE_ISOLATION is not set to 1/);

  const rootAccount = byId(await claudeReadiness(external({ uid: 0 })), "account");
  assert.equal(rootAccount.ok, false);
  assert.match(rootAccount.detail, /runs as root/);

  // A broken userns in external mode blocks (there is no runtime health check to prove otherwise).
  const blocked = await claudeReadiness(external({ run: async (file) => file === cli ? { code: 0, stdout: "2.1.337", stderr: "", timedOut: false } : { code: 1, stdout: "", stderr: "denied", timedOut: false } }));
  assert.equal(byId(blocked, "userns").advisory, undefined);
  assert.equal(blocked.ready, false);
});

test("sign-in portal settings are validated without echoing operator values", async () => {
  const { claudeReadiness } = await load();
  const cli = "/usr/local/bin/claude";
  const base = { METIS_CLAUDE_CODE_CLI: cli, METIS_NATIVE_ISOLATION: "1" };
  const run = (env: Record<string, string>, files: Record<string, Info> = {}) => claudeReadiness(fakeProbes({
    env, files: { [cli]: info("file"), "/app/package.json": info("file"), ...files }, executables: ["/usr/bin/bwrap", cli],
    run: async () => ({ code: 0, stdout: "2.1.337", stderr: "", timedOut: false }),
  }));

  const missing = byId(await run(base), "portal-url");
  assert.equal(missing.ok, false);
  assert.match(missing.detail, /METIS_CLAUDE_CLI_SIGN_IN_URL is not set/);

  const credentials = byId(await run({ ...base, METIS_CLAUDE_CLI_SIGN_IN_URL: "https://user:topsecretvalue@claude.fixture.invalid/" }), "portal-url");
  assert.equal(credentials.ok, false);
  assert.doesNotMatch(JSON.stringify(credentials), /topsecretvalue/);

  const plain = byId(await run({ ...base, METIS_CLAUDE_CLI_SIGN_IN_URL: "http://claude.fixture.invalid/" }), "portal-url");
  assert.equal(plain.ok, false);

  const goodUrl = byId(await run({ ...base, METIS_CLAUDE_CLI_SIGN_IN_URL: "https://claude.fixture.invalid/" }), "portal-url");
  assert.equal(goodUrl.ok, true, "a plain HTTPS hand-off URL is valid without a managed socket");
  const withPath = byId(await run({ ...base, METIS_CLAUDE_CLI_SIGN_IN_URL: "https://claude.fixture.invalid/portal/start" }), "portal-url");
  assert.equal(withPath.ok, true, "a hand-off URL may carry a path when no managed socket is configured");
  const managedWithPath = byId(await run({ ...base, METIS_CLAUDE_CLI_SIGN_IN_URL: "https://claude.fixture.invalid/portal", METIS_CLAUDE_CLI_ENROLL_SOCKET: "/run/metis-claude-enroll/enroll.sock" }), "portal-url");
  assert.equal(managedWithPath.ok, false, "the managed portal must be served from the origin root");

  const managed = { ...base, METIS_CLAUDE_CLI_SIGN_IN_URL: "https://claude.fixture.invalid/", METIS_CLAUDE_CLI_ENROLL_SOCKET: "/run/metis-claude-enroll/enroll.sock" };
  assert.equal(byId(await run(managed), "portal-url").ok, true);
  const noBroker = byId(await run(managed), "portal-socket");
  assert.equal(noBroker.ok, false);
  assert.match(noBroker.detail, /missing or is not a socket/);
  assert.equal(byId(await run(managed, { "/run/metis-claude-enroll/enroll.sock": info("socket") }), "portal-socket").ok, true);
  const badSocket = byId(await run({ ...managed, METIS_CLAUDE_CLI_ENROLL_SOCKET: "/tmp/../etc/x.sock" }), "portal-socket");
  assert.equal(badSocket.ok, false);
  assert.match(badSocket.detail, /normalized absolute \/run\/<name>\.sock path/);
});

test("report text never carries control characters or long tokens, whatever the host returns", async () => {
  const { claudeReadiness } = await load();
  const token = "ghp_" + "Z9y8X7w6".repeat(6);
  const report = await claudeReadiness(fakeProbes({
    env: { AI_CHAT_SERVICE_NAME: `bad\u0000${token}` },
    dataDir: `/data/\u001b[31m${token}`,
    writable: () => false,
    run: async () => ({ code: 1, stdout: "", stderr: `\u001b[31m${token}\nline2`, timedOut: false }),
  }));
  const text = JSON.stringify(report);
  assert.doesNotMatch(text, new RegExp(token));
  assert.doesNotMatch(text, /\\u001b|\\u0000/);
  for (const entry of report.checks) {
    assert.ok(entry.detail.length <= 700, `${entry.id} detail too long`);
    assert.ok((entry.hint ?? "").length <= 700, `${entry.id} hint too long`);
  }
});

test("compareVersions orders numerically", async () => {
  const { compareVersions } = await load();
  assert.equal(compareVersions([2, 1, 268], [2, 1, 268]), 0);
  assert.ok(compareVersions([2, 1, 99], [2, 1, 268]) < 0);
  assert.ok(compareVersions([2, 10, 0], [2, 9, 999]) > 0);
});

test("validPreparedServiceName accepts only plain service names", async () => {
  const { validPreparedServiceName } = await import("../server/providers/claude-code/prepared-runtime");
  assert.equal(validPreparedServiceName(undefined), "metis-ai");
  assert.equal(validPreparedServiceName("metis_2-b"), "metis_2-b");
  for (const bad of ["", "  ", "-x", "a/b", "a b", "a..b", "x".repeat(64), "a;rm"]) assert.equal(validPreparedServiceName(bad), null, JSON.stringify(bad));
});

// preparedClaudeHealth() keeps a 5 s/60 s cache keyed by service name, so each case uses its own service.
test("preparedClaudeHealth maps every failure mode to a named cause and a user-facing reason", async (t) => {
  const real = cp.spawn;
  const { preparedClaudeHealth, preparedClaudeFailureReason } = await import("../server/providers/claude-code/prepared-runtime");
  const reasonFilter = /[\\/@=:<>\r\n]|[A-Za-z0-9_-]{32,}/;
  const cases: Array<{ service: string; script: string; cause: string; reason: RegExp; exitCode?: number }> = [
    { service: "h-ready", script: `process.stdout.write('{"ready":true}')`, cause: "ok", reason: /./ },
    { service: "h-false", script: `process.stdout.write('{"ready":false}')`, cause: "not-ready", reason: /not ready/ },
    { service: "h-json", script: `process.stdout.write('nope')`, cause: "invalid-output", reason: /unexpected health response/ },
    { service: "h-big", script: `process.stdout.write("x".repeat(4000))`, cause: "output-too-large", reason: /unexpected health response/ },
    { service: "h-125", script: `process.stderr.write("bwrap: denied\\n"); process.exit(125)`, cause: "bridge-failed", reason: /refused the health check/, exitCode: 125 },
  ];
  for (const entry of cases) {
    process.env.AI_CHAT_SERVICE_NAME = entry.service;
    t.mock.method(cp, "spawn", (_command: string, _args: string[], options: cp.SpawnOptions) => real(process.execPath, ["-e", entry.script], options));
    syncBuiltinESMExports();
    const health = await preparedClaudeHealth();
    if (entry.cause === "ok") {
      assert.deepEqual(health, { ok: true }, entry.service);
    } else {
      assert.equal(health.ok, false, entry.service);
      if (!health.ok) {
        assert.equal(health.cause, entry.cause, entry.service);
        if (entry.exitCode !== undefined) assert.equal(health.exitCode, entry.exitCode);
        const reason = preparedClaudeFailureReason();
        assert.match(reason, entry.reason, entry.service);
        assert.doesNotMatch(reason, reasonFilter, "the enrollment reason filter would hide this message");
        assert.ok(reason.length <= 240);
      }
    }
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }

  process.env.AI_CHAT_SERVICE_NAME = "h-spawn";
  t.mock.method(cp, "spawn", () => { throw new Error("EACCES"); });
  syncBuiltinESMExports();
  const failed = await preparedClaudeHealth();
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.equal(failed.cause, "spawn-failed");
  assert.doesNotMatch(preparedClaudeFailureReason(), reasonFilter);
  t.mock.restoreAll();
  syncBuiltinESMExports();

  process.env.AI_CHAT_SERVICE_NAME = "bad name";
  const invalid = await preparedClaudeHealth();
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.cause, "invalid-service-name");
  assert.doesNotMatch(preparedClaudeFailureReason(), reasonFilter);
  process.env.AI_CHAT_SERVICE_NAME = SERVICE;
});

test("preparedClaudeHealth times out a silent runtime and names the cause", async (t) => {
  const real = cp.spawn;
  const { preparedClaudeHealth, preparedClaudeFailureReason } = await import("../server/providers/claude-code/prepared-runtime");
  process.env.AI_CHAT_SERVICE_NAME = "h-timeout";
  t.mock.method(cp, "spawn", (_command: string, _args: string[], options: cp.SpawnOptions) => real(process.execPath, ["-e", "setTimeout(()=>{},60000)"], options));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  syncBuiltinESMExports();
  const pending = preparedClaudeHealth();
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(4600);
  const health = await pending;
  assert.equal(health.ok, false);
  if (!health.ok) assert.equal(health.cause, "timeout");
  assert.match(preparedClaudeFailureReason(), /did not answer in time/);
  process.env.AI_CHAT_SERVICE_NAME = SERVICE;
});

// The installer leaves bridge.py as `bridge.py -> current/bridge.py`, `current -> gen-<sha256>`. These cases build that
// layout on the real filesystem and run the real lstat/realpath probes on it, rooted in a temporary directory.
// Ownership is faked (the suite does not run as root); kinds, link targets and modes are the real ones.
const HOME = path.posix.dirname(BRIDGE);

async function installTree(owners: Record<string, number> = {}) {
  const { claudeReadiness, defaultProbes } = await load();
  const fsRoot = realpathSync(mkdtempSync(path.join(root, "tree-")));
  const at = (virtual: string) => path.join(fsRoot, virtual);
  const dir = (virtual: string) => {
    mkdirSync(at(virtual), { recursive: true });
    for (let current = virtual; current !== "/"; current = path.posix.dirname(current)) chmodSync(at(current), 0o755);
  };
  const file = (virtual: string, mode = 0o444) => {
    dir(path.posix.dirname(virtual));
    writeFileSync(at(virtual), "# fixture\n");
    chmodSync(at(virtual), mode);
  };
  const link = (virtual: string, target: string) => {
    dir(path.posix.dirname(virtual));
    symlinkSync(target, at(virtual));
  };
  dir(HOME);
  const real = defaultProbes();
  const fake = fakeProbes();
  const inTree = (virtual: string) => virtual === "/" || virtual.startsWith("/usr/local");
  const probes = fakeProbes({
    stat: (virtual) => {
      if (!inTree(virtual)) return fake.stat(virtual);
      const found = real.stat(at(virtual));
      return found && { ...found, uid: owners[virtual] ?? 0 };
    },
    realpath: (virtual) => {
      if (!inTree(virtual)) return virtual;
      const found = real.realpath(at(virtual));
      return found && `/${path.relative(fsRoot, found)}`;
    },
  });
  const report = async () => {
    const result = await claudeReadiness(probes);
    return { bridge: byId(result, "bridge"), health: byId(result, "health"), ready: result.ready };
  };
  return { at, dir, file, link, report };
}

const GENERATION = `${HOME}/gen-fixture`;
const TARGET = `${GENERATION}/bridge.py`;

async function installedLayout(owners: Record<string, number> = {}) {
  const tree = await installTree(owners);
  tree.file(TARGET);
  tree.link(`${HOME}/current`, "gen-fixture");
  tree.link(BRIDGE, "current/bridge.py");
  return tree;
}

async function assertRejected(tree: Awaited<ReturnType<typeof installTree>>, cause: string, reason: RegExp) {
  const { bridge, health, ready } = await tree.report();
  assert.equal(bridge.ok, false, cause);
  assert.equal(bridge.cause, cause);
  assert.match(bridge.detail, reason);
  assert.equal(health.ok, false, "health must not run a rejected helper");
  assert.equal(ready, false);
  return bridge;
}

test("runtime helper: a regular root-owned file passes", async () => {
  const tree = await installTree();
  tree.file(BRIDGE, 0o644);
  const { bridge, ready } = await tree.report();
  assert.equal(bridge.ok, true, bridge.detail);
  assert.equal(bridge.cause, undefined);
  assert.equal(ready, true);
});

test("runtime helper: the installer's symlink into a generation directory passes", async () => {
  const tree = await installedLayout();
  const { bridge, health, ready } = await tree.report();
  assert.equal(bridge.ok, true, bridge.detail);
  assert.equal(health.ok, true, health.detail);
  assert.equal(ready, true);
});

test("runtime helper: a missing file is still reported as missing", async () => {
  const bridge = await assertRejected(await installTree(), "missing", /bridge\.py is missing\.$/);
  assert.match(bridge.hint ?? "", /--prepare-claude/);
});

test("runtime helper: a broken symlink is not reported as missing", async () => {
  const tree = await installTree();
  tree.link(BRIDGE, "current/bridge.py");
  const bridge = await assertRejected(tree, "symlink-broken", /is a broken symlink/);
  assert.doesNotMatch(bridge.detail, /is missing\.$/);
});

test("runtime helper: a symlink target owned by another user fails", async () => {
  const bridge = await assertRejected(await installedLayout({ [TARGET]: 1000 }), "symlink-target-owner", /symlink target not root-owned \(.*gen-fixture\/bridge\.py, uid 1000\)/);
  assert.match(bridge.hint ?? "", /sudo chown root:root /);
});

test("runtime helper: a group- or world-writable symlink target fails", async () => {
  for (const mode of [0o464, 0o446]) {
    const tree = await installedLayout();
    chmodSync(tree.at(TARGET), mode);
    const bridge = await assertRejected(tree, "symlink-target-writable", /symlink target writable by group\/others/);
    assert.match(bridge.hint ?? "", /sudo chmod go-w /);
  }
});

test("runtime helper: a symlink owned by another user fails", async () => {
  await assertRejected(await installedLayout({ [BRIDGE]: 1000 }), "symlink-owner", /the symlink itself is not root-owned/);
});

test("runtime helper: a symlink to a directory fails", async () => {
  const tree = await installTree();
  tree.dir(GENERATION);
  tree.link(BRIDGE, "gen-fixture");
  await assertRejected(tree, "symlink-target-type", /symlink target is not a regular file/);
});

test("runtime helper: every directory on the link and target paths must be root-only", async () => {
  for (const directory of ["/usr/local", HOME, GENERATION]) {
    const writable = await installedLayout();
    chmodSync(writable.at(directory), 0o775);
    const bridge = await assertRejected(writable, "directory-writable", /is writable by group\/others \(mode 775\)/);
    assert.ok(bridge.detail.includes(`directory ${directory} is`), bridge.detail);
    await assertRejected(await installedLayout({ [directory]: 1000 }), "directory-owner", /is not root-owned \(uid 1000\)/);
  }
  // A target outside the install directory is judged by its own path, not by the link's.
  const outside = await installTree();
  outside.file("/usr/local/share/elsewhere/bridge.py");
  chmodSync(outside.at("/usr/local/share/elsewhere"), 0o777);
  outside.link(BRIDGE, "../../../share/elsewhere/bridge.py");
  await assertRejected(outside, "directory-writable", /directory \/usr\/local\/share\/elsewhere is writable/);
});

test("runtime helper: regular files keep their own owner and mode reasons", async () => {
  const foreign = await installTree({ [BRIDGE]: 1000 });
  foreign.file(BRIDGE, 0o644);
  await assertRejected(foreign, "owner", /bridge\.py is not root-owned \(uid 1000\)/);
  const writable = await installTree();
  writable.file(BRIDGE, 0o666);
  await assertRejected(writable, "writable", /bridge\.py is writable by group\/others \(mode 666\)/);
});
