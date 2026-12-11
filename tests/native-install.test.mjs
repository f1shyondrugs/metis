import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import * as tar from "tar";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tag = "v9.8.7";

for (const mode of ["missing", "corrupt", "verified", "prepared", "upgrade-prepare", "existing", "migration", "migration-resume", "migration-conflict", "migration-dry-run", "managed-v2"]) {
  const prepare = mode === "prepared" || mode === "upgrade-prepare";
  const hasService = mode.startsWith("migration") || mode === "managed-v2" || mode === "upgrade-prepare";
  test("release installer transport: " + mode, { skip: process.platform === "win32" || ((hasService || prepare) && process.platform !== "linux") }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "metis-installer-test-"));
    try {
      const bin = path.join(tmp, "bin"), dest = path.join(tmp, "install");
      const trace = path.join(tmp, "trace");
      const put = (file, contents, executable = true) => fs.writeFileSync(file, contents, { mode: executable ? 0o700 : 0o600 });
      fs.mkdirSync(bin);
      fs.mkdirSync(path.join(tmp, "payload/.runtime"), { recursive: true });
      put(path.join(tmp, "payload/.runtime/node"), '#!/bin/sh\necho "VERIFIED_PAYLOAD_REACHED $*" >&2\nexit 42\n');
      fs.mkdirSync(path.join(tmp, "payload/scripts"));
      put(path.join(tmp, "payload/scripts/migrate-native-v1-linux.mjs"), "", false);
      if (prepare) {
        // This is a fixed synthetic operator: it cannot register a unit or run a command.
        for (const [file, contents] of Object.entries({
          "scripts/claude-native-install.py": 'import pathlib,sys\n' +
            'assert sys.flags.isolated and sys.flags.dont_write_bytecode\n' +
            'assert sys.argv[1:5] == ["provision","--service","metis-native-install-fixture","--install-dir"]\n' +
            'assert sys.argv[5] == '+JSON.stringify(dest)+'\n' +
            'rest = sys.argv[6:]\n' +
            // The prepared CLI follows the managed runtime in the install data directory.
            'managed = rest.index("--managed-runtime") if "--managed-runtime" in rest else -1\n' +
            'assert managed < 0 or rest[managed+1] == '+JSON.stringify(path.join(dest,"data/agent-runtimes/claude"))+'\n' +
            'if managed >= 0: del rest[managed:managed+2]\n' +
            'assert rest == ["--peer-uid","'+process.getuid()+'","--mcp-port","49632"]\n' +
            'pathlib.Path('+JSON.stringify(path.join(tmp,"prepared"))+').write_text("confirmed")\n',
          "scripts/claude-native-registry.txt":"https://registry.fixture.invalid/",
          "services/claude-native/bridge.py":"# fixture", "services/claude-native/runtime.py":"# fixture",
        })) { const filePath=path.join(tmp,"payload",file);fs.mkdirSync(path.dirname(filePath),{recursive:true});put(filePath,contents,false); }
      }
      const archive = path.join(tmp, "fixture.tar.gz");
      await tar.c({ cwd: tmp, gzip: true, file: archive }, ["payload"]);
      const digest = mode === "corrupt" ? "0".repeat(64) : createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
      if (mode === "existing" || hasService) fs.mkdirSync(dest);
      if (mode === "existing" || mode === "migration-resume" || mode === "managed-v2" || mode === "upgrade-prepare") {
        put(path.join(dest, ".metis-release.json"), '{"schemaVersion":1,"active":"v1.0.0-old"}', false);
      }
      if (hasService) put(path.join(dest, ".metis-ai-install.json"), '{}', false);
      if (mode === "upgrade-prepare") {
        put(path.join(dest,".metis-package-updates-v1"),"1",false);
        put(path.join(dest,".env"),"MCP_PORT=49632\n",false);
      }
      if (mode === "migration-resume" || mode === "managed-v2") fs.mkdirSync(path.join(dest, ".metis-v1-bridge"));
      if (mode === "managed-v2") put(path.join(dest, ".metis-package-updates-v1"), "1\n", false);
      put(path.join(bin, "curl"), [
        '#!/bin/sh',
        'for arg in "$@"; do case "$arg" in',
        '  https://api.github.com/*/releases/*) printf \'{"tag_name":"%s","assets":[{"name":"SHA256SUMS"}]}\\n\' "$TEST_TAG"; exit 0;;',
        '  https://github.com/*/releases/download/*.sha256) echo sidecar >>"$TEST_TRACE"; [ "$TEST_MODE" != "missing" ] || exit 22; printf "%s  %s\\n" "$TEST_DIGEST" "${arg##*/}" | sed "s/\\.sha256$//"; exit 0;;',
        '  https://github.com/*/releases/download/*.tar.gz) for flag in \"$@\"; do [ \"$flag\" != \"-fsSIL\" ] || { printf \"HTTP/1.1 200 OK\\r\\nContent-Length: %s\\r\\n\\r\\n\" \"$(wc -c <\"$TEST_ARCHIVE\" | tr -d \" \")\"; exit 0; }; done; echo archive >>\"$TEST_TRACE\"; next=0; for flag in \"$@\"; do if [ \"$next\" -eq 1 ]; then cp \"$TEST_ARCHIVE\" \"$flag\"; exit; fi; [ \"$flag\" != \"-o\" ] || next=1; done;;',
        'esac; done',
        'echo unexpected-curl >>"$TEST_TRACE"; exit 1',
      ].join("\n"));
      for (const command of ["git", "pnpm", "npm", "brew", "sudo", "apt-get", "dnf", "yum", "pacman"]) {
        put(path.join(bin, command), '#!/bin/sh\necho forbidden-tool >>"$TEST_TRACE"\nexit 99\n');
      }
      if(prepare) put(path.join(bin,"sudo"), '#!/bin/sh\n[ "$1" = /usr/bin/env ] || exit 99\nexec "$@"\n');
      put(path.join(bin, "systemctl"), [
        '#!/bin/sh',
        'case "$*" in *"-p User --value"*) printf "%s\\n" "$USER";exit 0;; esac',
        'if [ "$TEST_HAS_SERVICE" = yes ]; then case "$1" in',
        'cat) exit 0;; is-active) echo active; exit 0;; show) echo "$TEST_INSTALL"; exit 0;;',
        'esac; fi',
        '[ "$1" = cat ] && exit 1',
        'echo forbidden-service >>"$TEST_TRACE"; exit 99',
      ].join("\n"));
      put(path.join(bin, "launchctl"), '#!/bin/sh\n[ "$1" = print ] && exit 1\necho forbidden-service >>"$TEST_TRACE"\nexit 99\n');
      // Fixtures abort at or before bootstrap; no service can be registered.
      let script = path.join(root, process.platform === "darwin" ? "install/macos.sh" : "install/linux.sh");
      if (process.platform === "linux") {
        // Transport tests supply an already provisioned binary. Never install host packages.
        put(path.join(bin, "bwrap"), "#!/bin/sh\nexit 0\n");
        const fixtureScript = path.join(tmp, "linux.sh");
        put(fixtureScript, fs.readFileSync(script, "utf8").replaceAll("/usr/bin/bwrap", '"$HOME/bin/bwrap"').replace("/run/metis-claude-install.", tmp+"/private-stage."));
        script = fixtureScript;
      }
      const args = hasService ? [] : ["--non-interactive", "--install-dir", dest, "--service-name", "metis-native-install-fixture",
        "--version", tag, "--port", "49631", "--mcp-port", "49632", "--deny-root-agents"];
      if (mode === "upgrade-prepare") args.push("--prepare-claude","--service-name","metis-native-install-fixture","--version",tag);
      if (mode === "migration-conflict") args.push("--install-dir", path.join(tmp, "different"));
      if (mode === "migration-dry-run") args.push("--dry-run");
      // The migration and recovery cases deliberately invoke the installer with no arguments.
      const result = spawnSync("bash", [script, ...args], {
        env: { ...process.env, HOME: tmp, PATH: bin + path.delimiter + process.env.PATH, USER: os.userInfo().username, METIS_AI_REPO_URL: prepare ? "https://github.com/f1shyondrugs/metis-ai.git" : "https://github.com/example/metis.git",
          METIS_AI_INSTALL_DIR: "", TEST_HAS_SERVICE: hasService ? "yes" : "no",
          TEST_MODE: mode, TEST_TAG: tag, TEST_TRACE: trace, TEST_ARCHIVE: archive, TEST_DIGEST: digest, TEST_INSTALL: dest }, encoding: "utf8", timeout: 15000,
      });
      assert.ifError(result.error);
      if(prepare) assert.equal(fs.readFileSync(path.join(tmp,"prepared"),"utf8"),"confirmed");
      if (mode === "upgrade-prepare") {
        assert.equal(result.status,0,result.stderr);
        assert.doesNotMatch(result.stderr,/VERIFIED_PAYLOAD_REACHED/);
        assert.match(result.stdout,/Claude preparation finished/);
      } else if (mode === "migration-dry-run") {
        assert.equal(result.status, 0);
        assert.match(result.stdout, /Dry run: V1 migration for metis-ai.service/);
        assert.ok(result.stdout.includes(dest));
      } else {
        const migration = /VERIFIED_PAYLOAD_REACHED.*migrate-native-v1-linux\.mjs.*--install-dir.*--archive/;
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, {
          missing: /No checksum/, corrupt: /SHA256 mismatch/, verified: /VERIFIED_PAYLOAD_REACHED.*native-install-bootstrap\.mjs/, prepared: /VERIFIED_PAYLOAD_REACHED.*native-install-bootstrap\.mjs/,
          existing: /already installed/, migration, "migration-resume": migration,
          "migration-conflict": /specified directory is not the selected Metis service/, "managed-v2": /Use Settings > Updates/,
        }[mode]);
        if (mode === "migration" || mode === "migration-resume") assert.ok(result.stderr.includes("--install-dir " + dest));
      }
      const actions = fs.existsSync(trace) ? fs.readFileSync(trace, "utf8").trim().split("\n") : [];
      const noDownload = ["existing", "managed-v2", "migration-dry-run", "migration-conflict"].includes(mode);
      assert.deepEqual(actions, noDownload ? [] : mode === "missing" ? ["sidecar"] : ["sidecar", "archive"]);
      assert.deepEqual(fs.readdirSync(tmp).filter(name => name.startsWith(".metis-download")), []);
      assert.equal(fs.existsSync(dest), mode === "existing" || hasService);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
}

test("bootstrap CLI runs when its parent directory is reached through a symlink", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "metis-bootstrap-path-"));
  try {
    const link = path.join(temp, "alias");
    fs.symlinkSync(root, link, process.platform === "win32" ? "junction" : "dir");
    const result = spawnSync(process.execPath, [path.join(link, "scripts/native-install-bootstrap.mjs")],
      { encoding: "utf8", timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected installation directory and published tag/);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test("Windows installer parses without running or registering anything", { skip: process.platform !== "win32" }, () => {
  const source = ["$t=$null;$e=$null",
    "[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'install/windows.ps1'),[ref]$t,[ref]$e)|Out-Null",
    "if($e.Count){$e|ForEach-Object{$_.Message};exit 1}", "'INSTALLER_PARSE_OK'"].join(";");
  const encoded = Buffer.from(source, "utf16le").toString("base64");
  assert.match(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { cwd: root, encoding: "utf8", windowsHide: true }), /INSTALLER_PARSE_OK/);
});
