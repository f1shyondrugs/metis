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

for (const mode of ["missing", "corrupt", "verified", "existing", "migration"]) {
  test("release installer transport: " + mode, { skip: process.platform === "win32" || (mode === "migration" && process.platform !== "linux") }, async () => {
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
      const archive = path.join(tmp, "fixture.tar.gz");
      await tar.c({ cwd: tmp, gzip: true, file: archive }, ["payload"]);
      const digest = mode === "corrupt" ? "0".repeat(64) : createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
      if (mode === "existing") {
        fs.mkdirSync(dest);
        put(path.join(dest, ".metis-release.json"), '{"schemaVersion":1,"active":"v1.0.0-old"}', false);
      }
      if (mode === "migration") {
        fs.mkdirSync(dest);
        put(path.join(dest, ".metis-ai-install.json"), '{}', false);
      }
      put(path.join(bin, "curl"), [
        '#!/bin/sh',
        'for arg in "$@"; do case "$arg" in',
        '  https://api.github.com/*/releases/*) printf \'{"tag_name":"%s","assets":[{"name":"SHA256SUMS"}]}\\n\' "$TEST_TAG"; exit 0;;',
        '  https://github.com/*/releases/download/*.sha256) echo sidecar >>"$TEST_TRACE"; [ "$TEST_MODE" != "missing" ] || exit 22; printf "%s  %s\\n" "$TEST_DIGEST" "${arg##*/}" | sed "s/\\.sha256$//"; exit 0;;',
        '  https://github.com/*/releases/download/*.tar.gz) echo archive >>"$TEST_TRACE"; next=0; for flag in "$@"; do if [ "$next" -eq 1 ]; then cp "$TEST_ARCHIVE" "$flag"; exit; fi; [ "$flag" != "-o" ] || next=1; done;;',
        'esac; done',
        'echo unexpected-curl >>"$TEST_TRACE"; exit 1',
      ].join("\n"));
      for (const command of ["git", "pnpm", "npm", "brew", "sudo"]) {
        put(path.join(bin, command), '#!/bin/sh\necho forbidden-tool >>"$TEST_TRACE"\nexit 99\n');
      }
      put(path.join(bin, "systemctl"), [
        '#!/bin/sh',
        'if [ "$TEST_MODE" = migration ]; then case "$1" in',
        'cat) exit 0;; is-active) echo active; exit 0;; show) echo "$TEST_INSTALL"; exit 0;;',
        'esac; fi',
        '[ "$1" = cat ] && exit 1',
        'echo forbidden-service >>"$TEST_TRACE"; exit 99',
      ].join("\n"));
      put(path.join(bin, "launchctl"), '#!/bin/sh\n[ "$1" = print ] && exit 1\necho forbidden-service >>"$TEST_TRACE"\nexit 99\n');
      // Fixtures abort at or before bootstrap; no service can be registered.
      const script = path.join(root, process.platform === "darwin" ? "install/macos.sh" : "install/linux.sh");
      const result = spawnSync("bash", [script, "--non-interactive", "--install-dir", dest, "--service-name", "metis-native-install-fixture",
        "--version", tag, ...(mode === "migration" ? ["--migrate-v1"] : ["--port", "49631", "--mcp-port", "49632", "--deny-root-agents"])], {
        env: { ...process.env, HOME: tmp, PATH: bin + path.delimiter + process.env.PATH, METIS_AI_REPO_URL: "https://github.com/example/metis.git",
          TEST_MODE: mode, TEST_TAG: tag, TEST_TRACE: trace, TEST_ARCHIVE: archive, TEST_DIGEST: digest, TEST_INSTALL: dest }, encoding: "utf8", timeout: 15000,
      });
      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, {missing: /No checksum/, corrupt: /SHA256 mismatch/, verified: /VERIFIED_PAYLOAD_REACHED.*native-install-bootstrap\.mjs/, existing: /already installed/, migration: /VERIFIED_PAYLOAD_REACHED.*migrate-native-v1-linux\.mjs.*--install-dir.*--archive/}[mode]);
      const actions = fs.existsSync(trace) ? fs.readFileSync(trace, "utf8").trim().split("\n") : [];
      assert.deepEqual(actions, mode === "existing" ? [] : mode === "missing" ? ["sidecar"] : ["sidecar", "archive"]);
      assert.deepEqual(fs.readdirSync(tmp).filter(name => name.startsWith(".metis-download")), []);
      assert.equal(fs.existsSync(dest), mode === "existing" || mode === "migration");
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
