import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(path.join(root, "install/linux.sh"), "utf8");
function body(name) {
  const start = source.indexOf("\n" + name + "() {");
  assert.ok(start >= 0, name);
  return source.slice(start + 1, source.indexOf("\n}\n", start) + 3);
}
const PRELUDE = 'die() { printf "Error: %s\\n" "$*" >&2; exit 1; }\n';
function fixture(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "metis-preflight-"));
  mkdirSync(path.join(dir, "bin"));
  const stub = (name, script) => writeFileSync(path.join(dir, "bin", name), "#!/bin/bash\n" + script, { mode: 0o755 });
  const exec = (script, env = {}) => spawnSync("/bin/bash", ["-c", PRELUDE + script], {
    encoding: "utf8", env: { ...process.env, PATH: path.join(dir, "bin") + ":" + process.env.PATH, ...env },
  });
  try { run({ dir, stub, exec }); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const detect = () => body("detect_package_arch") + "\ndetect_package_arch\n";

test("architecture: x86_64 and a consistent arm64 system map to their packages", () => fixture(({ stub, exec }) => {
  stub("uname", 'echo "$FAKE_MACHINE"\n');
  stub("dpkg", 'echo "$FAKE_DPKG"\n');
  stub("getconf", 'echo "$FAKE_BITS"\n');
  const x64 = exec(detect(), { FAKE_MACHINE: "x86_64", FAKE_DPKG: "amd64", FAKE_BITS: "64" });
  assert.equal(x64.status, 0); assert.equal(x64.stdout.trim(), "x64");
  const arm = exec(detect(), { FAKE_MACHINE: "aarch64", FAKE_DPKG: "arm64", FAKE_BITS: "64" });
  assert.equal(arm.status, 0); assert.equal(arm.stdout.trim(), "arm64");
}));
test("architecture: 64-bit kernel with 32-bit userland (Raspberry Pi OS armhf) fails with the cause and the fix", () => fixture(({ stub, exec }) => {
  stub("uname", 'echo aarch64\n');
  stub("dpkg", "echo armhf\n");
  stub("getconf", "echo 32\n");
  const result = exec(detect());
  assert.equal(result.status, 1);
  assert.match(result.stderr, /kernel is 64-bit \(aarch64\)/);
  assert.match(result.stderr, /32-bit \(userland armhf/);
  assert.match(result.stderr, /64-bit OS image/);
  assert.match(result.stderr, /No local build was started/);
  assert.equal(result.stdout, "");
}));
test("architecture: 32-bit ARM and unknown machines get a clear error", () => fixture(({ stub, exec }) => {
  stub("uname", 'echo "$FAKE_MACHINE"\n');
  const arm32 = exec(detect(), { FAKE_MACHINE: "armv7l" });
  assert.equal(arm32.status, 1);
  assert.match(arm32.stderr, /32-bit ARM system \(armv7l\)/);
  const other = exec(detect(), { FAKE_MACHINE: "riscv64" });
  assert.equal(other.status, 1);
  assert.match(other.stderr, /No prebuilt Metis package for riscv64/);
}));
test("disk space: required size is five times the package plus a reserve", () => fixture(({ exec }) => {
  const result = exec(body("required_free_bytes") + "\nrequired_free_bytes 788000000\n");
  assert.equal(result.stdout.trim(), String(788000000 * 5 + 512 * 1024 * 1024));
}));
test("disk space: too little free space fails before any download and shows required and available size", () => fixture(({ dir, stub, exec }) => {
  stub("df", 'printf "Filesystem 1024-blocks Used Available Capacity Mounted\\nfake 9999999 9000000 %s 90%% /\\n" "$FAKE_AVAIL_KB"\n');
  const script = [body("required_free_bytes"), body("format_mib"), body("check_free_space"), `check_free_space "${dir}" 788000000`].join("\n");
  const tight = exec(script, { FAKE_AVAIL_KB: String(1500 * 1024) });
  assert.equal(tight.status, 1);
  assert.match(tight.stderr, /Not enough free disk space/);
  assert.match(tight.stderr, /4\d{3} MiB required/);
  assert.match(tight.stderr, /1500 MiB available/);
  assert.match(tight.stderr, /Nothing was changed/);
  assert.equal(exec(script, { FAKE_AVAIL_KB: String(20 * 1024 * 1024) }).status, 0);
}));
test("disk space: unknown package size or unreadable df never blocks", () => fixture(({ dir, stub, exec }) => {
  stub("df", "exit 1\n");
  const lib = [body("required_free_bytes"), body("format_mib"), body("check_free_space")].join("\n");
  assert.equal(exec(lib + `\ncheck_free_space "${dir}" 0\n`).status, 0);
  const unreadable = exec(lib + `\ncheck_free_space "${dir}" 788000000\n`);
  assert.equal(unreadable.status, 0);
  assert.match(unreadable.stderr, /could not determine free disk space/);
}));
test("host warnings: missing memory cgroup controller and unsynchronized clock warn without failing", () => fixture(({ dir, stub, exec }) => {
  writeFileSync(path.join(dir, "controllers"), "cpuset cpu io pids\n");
  stub("timedatectl", 'if [[ "$*" == *show* ]]; then echo "$FAKE_SYNC"; fi\n');
  const script = body("warn_host_preflight") + "\nwarn_host_preflight\necho survived\n";
  const bad = exec(script, { METIS_CGROUP_CONTROLLERS_FILE: path.join(dir, "controllers"), FAKE_SYNC: "no" });
  assert.equal(bad.status, 0);
  assert.match(bad.stdout, /survived/);
  assert.match(bad.stderr, /Warning: .*memory cgroup controller is disabled/);
  assert.match(bad.stderr, /cgroup_disable=memory/);
  assert.match(bad.stderr, /Warning: .*clock is not synchronized/);
  writeFileSync(path.join(dir, "controllers"), "cpuset cpu io memory pids\n");
  const good = exec(script, { METIS_CGROUP_CONTROLLERS_FILE: path.join(dir, "controllers"), FAKE_SYNC: "yes" });
  assert.equal(good.status, 0);
  assert.doesNotMatch(good.stderr, /Warning/);
}));
test("download: install_prebuilt_package uses stall detection, a size completeness check and the preflights", () => {
  const start = source.indexOf("\ninstall_prebuilt_package() (");
  assert.ok(start >= 0);
  const fn = source.slice(start, source.indexOf("\n)\n", start) + 3);
  assert.match(fn, /detect_package_arch/);
  assert.match(fn, /check_free_space/);
  assert.match(fn, /warn_host_preflight/);
  assert.match(fn, /--speed-limit 10240 --speed-time 120/);
  assert.match(fn, /is incomplete \(/);
  assert.doesNotMatch(fn, /--max-time 1200/);
});

test("install_node: uses detect_package_arch instead of its own uname mapping", () => {
  const start = source.indexOf("\ninstall_node() {");
  assert.ok(start >= 0);
  const fn = source.slice(start, source.indexOf("\n}\n", start) + 3);
  assert.match(fn, /arch="\$\(detect_package_arch\)"/);
  assert.doesNotMatch(fn, /uname -m/);
  assert.doesNotMatch(fn, /armv7l/);
  assert.match(fn, /linux-\$\{arch\}\.tar\.xz/);
});

test("install_node: a 32-bit userland under a 64-bit kernel stops with the clear message before any download", () => fixture(({ stub, exec }) => {
  stub("uname", 'echo "$FAKE_MACHINE"\n');
  stub("dpkg", 'echo armhf\n');
  stub("getconf", "echo 32\n");
  stub("curl", 'echo curl-called >&2; exit 9\n');
  const script = [
    "set -e",
    "version_at_least_22() { return 1; }",
    "confirm_install() { return 0; }",
    "read_env_key() { :; }",
    "NODE_VERSION=22.0.0",
    body("detect_package_arch"),
    body("install_node"),
    'install_node "$1"',
  ].join("\n");
  const result = exec(script.replace('install_node "$1"', 'install_node "$PWD/install-target"'), { FAKE_MACHINE: "aarch64" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /kernel is 64-bit \(aarch64\) but the installed system is 32-bit/);
  assert.doesNotMatch(result.stderr, /curl-called/);
}));

test("systemd preflight: missing systemd aborts with SYSTEMD_MISSING and an untouched host", () => fixture(({ dir, exec }) => {
  const script = (dry, target) => `dry_run=${dry}\n${body("require_systemd")}\nrequire_systemd "${target}"\necho continued`;
  const missing = exec(script(0, path.join(dir, "no-systemd")));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /SYSTEMD_MISSING/);
  assert.match(missing.stderr, /Nothing was changed/);
  assert.match(missing.stderr, /systemd host/);
  assert.doesNotMatch(missing.stdout, /continued/);
  const present = exec(script(0, dir));
  assert.equal(present.status, 0); assert.match(present.stdout, /continued/);
  const dry = exec(script(1, path.join(dir, "no-systemd")));
  assert.equal(dry.status, 0);
  assert.match(dry.stderr, /Warning: SYSTEMD_MISSING/);
  assert.match(dry.stdout, /continued/);
}));
test("systemd preflight: runs after option parsing and before any network or package work", () => {
  const call = source.indexOf("\nrequire_systemd\n");
  assert.ok(call > 0, "require_systemd call");
  for (const later of ["api.github.com/repos", "ensure_bubblewrap installer", "install_prebuilt_package linux", "detect_existing_service"]) {
    const index = source.indexOf(later, call);
    assert.ok(index > call, later + " must come after the systemd preflight");
  }
});
test("libc preflight: Alpine/musl aborts with UNSUPPORTED_LIBC and an untouched host, dry-run only warns", () => fixture(({ dir, stub, exec }) => {
  const lib = (dry, rootDir) => `dry_run=${dry}\n${body("host_uses_musl")}\n${body("require_glibc")}\nrequire_glibc "${rootDir}"\necho continued`;
  const alpine = path.join(dir, "alpine");
  mkdirSync(path.join(alpine, "etc"), { recursive: true });
  writeFileSync(path.join(alpine, "etc/alpine-release"), "3.20.0\n");
  stub("ldd", 'echo "musl libc (x86_64)" >&2; exit 1\n');
  const real = exec(lib(0, alpine));
  assert.equal(real.status, 1);
  assert.match(real.stderr, /UNSUPPORTED_LIBC/);
  assert.match(real.stderr, /Alpine\/musl is not supported/);
  assert.match(real.stderr, /glibc binaries and needs systemd/);
  assert.match(real.stderr, /Debian, Ubuntu, Fedora, Rocky or Arch/);
  assert.match(real.stderr, /Nothing was changed/);
  assert.match(real.stderr, /\(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\)/);
  assert.doesNotMatch(real.stdout, /continued/);
  const dry = exec(lib(1, alpine));
  assert.equal(dry.status, 0);
  assert.match(dry.stderr, /Warning: UNSUPPORTED_LIBC/);
  assert.match(dry.stdout, /continued/);
}));
test("libc preflight: glibc hosts pass, even with musl loader files next to glibc; musl is found by ldd or loader files", () => fixture(({ dir, stub, exec }) => {
  const lib = (rootDir) => `dry_run=0\n${body("host_uses_musl")}\n${body("require_glibc")}\nrequire_glibc "${rootDir}"\necho continued`;
  const debian = path.join(dir, "debian");
  mkdirSync(path.join(debian, "lib"), { recursive: true });
  writeFileSync(path.join(debian, "lib/ld-musl-x86_64.so.1"), "");
  stub("ldd", 'echo "ldd (Debian GLIBC 2.36-9) 2.36"\n');
  const glibc = exec(lib(debian));
  assert.equal(glibc.status, 0); assert.match(glibc.stdout, /continued/);
  const viaLdd = path.join(dir, "plain");
  mkdirSync(viaLdd);
  stub("ldd", 'echo "musl libc (aarch64)" >&2; exit 1\n');
  const musl = exec(lib(viaLdd));
  assert.equal(musl.status, 1); assert.match(musl.stderr, /UNSUPPORTED_LIBC/);
  const loaderOnly = path.join(dir, "loader");
  mkdirSync(path.join(loaderOnly, "lib"), { recursive: true });
  writeFileSync(path.join(loaderOnly, "lib/ld-musl-x86_64.so.1"), "");
  stub("ldd", "exit 127\n");
  const byFile = exec(lib(loaderOnly));
  assert.equal(byFile.status, 1); assert.match(byFile.stderr, /UNSUPPORTED_LIBC/);
  const noSignal = exec(lib(viaLdd));
  assert.equal(noSignal.status, 0); assert.match(noSignal.stdout, /continued/);
}));
test("libc preflight: runs after option parsing, before the systemd check and before any network or package work", () => {
  const call = source.indexOf("\nrequire_glibc\nrequire_systemd\n");
  assert.ok(call > 0, "require_glibc call directly before require_systemd");
  for (const later of ["api.github.com/repos", "ensure_bubblewrap installer", "install_prebuilt_package linux", "detect_existing_service"]) {
    assert.ok(source.indexOf(later, call) > call, later + " must come after the libc preflight");
  }
});
test("claude preparation: a host without systemd fails with a concrete message instead of a traceback", () => {
  const python = readFileSync(path.join(root, "scripts/claude-native-install.py"), "utf8");
  assert.match(python, /except FileNotFoundError:\s+raise SystemExit\(SYSTEMD_MISSING_MESSAGE\)/);
  assert.match(python, /SYSTEMD_MISSING: \/usr\/bin\/systemctl is not available/);
  assert.match(python, /Run --prepare-claude/);
});

test("python3 preflight: present is a no-op, missing aborts with PYTHON3_MISSING and a distro command", () => fixture(({ stub, exec }) => {
  const fn = body("ensure_python3").replace(/\/usr\/bin\/python3/g, "$PY3");
  const script = `PY3="$FAKE_PY3"\nconfirm_install() { return "$FAKE_CONFIRM"; }\ninstall_system_package() { echo "installing $1" >&2; return "$FAKE_INSTALL"; }\n${fn}\nensure_python3\necho continued`;
  const present = exec(script, { FAKE_PY3: "/bin/sh", FAKE_CONFIRM: "0", FAKE_INSTALL: "0" });
  assert.equal(present.status, 0); assert.match(present.stdout, /continued/);
  stub("apt-get", "exit 0\n");
  const declined = exec(script, { FAKE_PY3: "/nonexistent/python3", FAKE_CONFIRM: "1", FAKE_INSTALL: "0" });
  assert.equal(declined.status, 1);
  assert.match(declined.stderr, /PYTHON3_MISSING/);
  assert.match(declined.stderr, /sudo apt-get install -y python3/);
  assert.match(declined.stderr, /Nothing was changed/);
  assert.doesNotMatch(declined.stderr, /installing python3/);
  const failed = exec(script, { FAKE_PY3: "/nonexistent/python3", FAKE_CONFIRM: "0", FAKE_INSTALL: "1" });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /installing python3/);
  assert.match(failed.stderr, /could not be installed automatically/);
}));
test("python3 preflight: runs before the Claude preparation helper in both entry points", () => {
  const prepare = source.slice(source.indexOf("\nprepare_source_claude() {"));
  assert.ok(prepare.indexOf("ensure_python3") > 0 && prepare.indexOf("ensure_python3") < prepare.indexOf("/usr/bin/python3 -I -B"));
  const prebuilt = source.slice(source.indexOf("\ninstall_prebuilt_package() ("));
  assert.ok(prebuilt.indexOf("ensure_python3") > 0 && prebuilt.indexOf("ensure_python3") < prebuilt.indexOf("stage_claude_release"));
  assert.match(source, /PYTHON3_MISSING/);
});

test("package install order: free-space check runs before bubblewrap and python3 installs", () => {
  const prebuilt = source.slice(source.indexOf("\ninstall_prebuilt_package() ("));
  const space = prebuilt.indexOf("check_free_space \"$parent\"");
  const bwrap = prebuilt.indexOf("ensure_bubblewrap installer");
  const py = prebuilt.indexOf("ensure_python3");
  assert.ok(space > 0 && bwrap > space && py > bwrap, "space < bubblewrap < python3");
  assert.ok(prebuilt.indexOf("curl", prebuilt.indexOf("package_url")) > 0);
  assert.match(source, /assert_available_ports "\$port" "\$mcp_port"\n\(\( prebuilt \)\) \|\| ensure_bubblewrap installer/);
});
test("unset USER: no bare $USER is left under set -u", () => {
  const bare = source.split("\n").filter((l) => /\$USER\b|\$\{USER\}/.test(l) && !/SUDO_USER/.test(l));
  assert.deepEqual(bare, []);
  assert.ok((source.match(/\$\{USER:-\$\(id -un\)\}/g) || []).length >= 3);
});
test("offline lookup: unreachable curl exit codes report UPDATE_OFFLINE, HTTP errors keep their message", () => fixture(({ exec }) => {
  const script = body("die_github_lookup") + 'die_github_lookup "$FAKE_RC" "Could not resolve the latest stable Metis AI release."\n';
  for (const rc of ["6", "7", "28"]) {
    const offline = exec(script, { FAKE_RC: rc });
    assert.equal(offline.status, 1);
    assert.match(offline.stderr, /UPDATE_OFFLINE/);
    assert.match(offline.stderr, new RegExp("curl exit " + rc));
    assert.match(offline.stderr, /network, DNS and proxy/);
    assert.match(offline.stderr, /Nothing was changed/);
  }
  const http = exec(script, { FAKE_RC: "22" });
  assert.equal(http.status, 1);
  assert.match(http.stderr, /Could not resolve the latest stable/);
  assert.doesNotMatch(http.stderr, /UPDATE_OFFLINE/);
}));

test("installer copy: public/install/linux.sh is byte-identical to install/linux.sh", () => {
  const publicCopy = readFileSync(path.join(root, "public/install/linux.sh"));
  assert.ok(publicCopy.equals(readFileSync(path.join(root, "install/linux.sh"))),
    "run: cp install/linux.sh public/install/linux.sh");
});
test("dry-run detection line: reports distro, arch, package manager, systemd and missing packages without paths or secrets", () => fixture(({ dir, stub, exec }) => {
  const osRelease = path.join(dir, "os-release");
  writeFileSync(osRelease, 'NAME="Debian GNU/Linux"\nID=debian\nVERSION_ID="12"\nSECRET_TOKEN=do-not-print\n');
  const systemdDir = path.join(dir, "systemd");
  mkdirSync(systemdDir);
  stub("apt-get", "exit 0\n");
  const lib = body("host_detection_line");
  const withSystemd = exec(`${lib}\nhost_detection_line "${osRelease}" "${systemdDir}"`, { PATH: `${path.join(dir, "bin")}:/usr/bin:/bin` });
  assert.equal(withSystemd.status, 0);
  assert.match(withSystemd.stdout, /^Detected: distro=debian-12; arch=[A-Za-z0-9_]+; package manager=apt; systemd=yes; missing packages=[a-z0-9, ]+ \(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\)\n$/);
  assert.doesNotMatch(withSystemd.stdout, /do-not-print|SECRET|\/tmp|\/root|\/home/);
  const noSystemd = exec(`${lib}\nhost_detection_line "${osRelease}" "${path.join(dir, "absent")}"`);
  assert.match(noSystemd.stdout, /systemd=no;/);
  const unknown = exec(`${lib}\nhost_detection_line "${path.join(dir, "none")}" "${systemdDir}"`);
  assert.match(unknown.stdout, /distro=unknown;/);
  const hostile = path.join(dir, "hostile");
  writeFileSync(hostile, "ID=$(touch pwned)\n");
  const injected = exec(`${lib}\nhost_detection_line "${hostile}" "${systemdDir}"`);
  assert.match(injected.stdout, /distro=unknown;/);
}));
test("dry-run detection line: only printed under --dry-run, after the preflights and before any network lookup", () => {
  assert.match(source, /if \(\( dry_run \)\); then host_detection_line; fi/);
  const call = source.indexOf("if (( dry_run )); then host_detection_line; fi");
  assert.ok(source.indexOf("\nrequire_systemd\n") < call, "after require_systemd");
  assert.ok(source.indexOf("api.github.com/repos", call) > call, "before the release lookup");
});

test('pacman installs never partially upgrade and report a stale database', () => {
  assert.doesNotMatch(source.replace(/^\s*#.*$/gm, ''), /pacman\s+-S[a-z]*[yu]\s+(--|\$|")/);
  fixture(({ stub, exec, dir }) => {
    stub('pacman', 'echo "$*" >> "$STUB_LOG"; if [ -n "$PACMAN_FAIL" ]; then echo "$PACMAN_FAIL" >&2; exit 1; fi');
    // Isolated PATH: the functions probe apt-get/dnf/yum first, so no real package manager may be reachable.
    for (const tool of ['env', 'mktemp', 'tee', 'grep', 'rm', 'date']) {
      symlinkSync(['/usr/bin', '/bin'].map((d) => path.join(d, tool)).find((file) => existsSync(file)), path.join(dir, 'bin', tool));
    }
    stub('make', 'exit 0'); // no compiler, so ensure_native_build_tools still installs
    const log = path.join(dir, 'pacman.log');
    const run = (call, fail = '') => exec(`set -Eeuo pipefail; export STUB_LOG='${log}' PACMAN_FAIL='${fail}'; pm=pacman; run_privileged() { "$@"; };
${body('pacman_install')}
${body('install_system_package')}
${body('ensure_native_build_tools')}
${call}; echo "continued $?"`, { PATH: path.join(dir, 'bin') });
    assert.match(run('install_system_package git').stdout, /continued 0/);
    assert.match(run('ensure_native_build_tools').stdout, /continued 0/);
    assert.equal(readFileSync(log, 'utf8'), '-S --needed --noconfirm git\n-S --needed --noconfirm base-devel python\n');
    for (const cause of ['error: target not found: git', 'error: failed retrieving file: The requested URL returned error: 404']) {
      for (const call of ['install_system_package git', 'ensure_native_build_tools', 'install_system_package python >&2 || true']) {
        const r = run(call, cause);
        assert.equal(r.status, 1);
        assert.doesNotMatch(r.stdout, /continued/);
        assert.match(r.stderr, /PACKAGE_DB_STALE: .*sudo pacman -Syu.*Nothing was changed.*\(\d{4}-\d\d-\d\dT[\d:]+Z\)/);
      }
    }
    const other = run('install_system_package git || echo failed', 'error: could not lock database');
    assert.match(other.stdout, /failed/);
    assert.doesNotMatch(other.stderr, /PACKAGE_DB_STALE/);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /-S[a-z]*[yu]/);
  });
});
