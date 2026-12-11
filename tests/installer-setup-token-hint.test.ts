import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const source = readFileSync(new URL("../install/linux.sh", import.meta.url), "utf8");
const publicSource = readFileSync(new URL("../public/install/linux.sh", import.meta.url), "utf8");
const TOKEN = "synthetic-token-9f2c41d7-not-real";

function body(name: string): string {
  const start = source.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name} must exist`);
  return source.slice(start + 1, source.indexOf("\n}\n", start) + 3);
}

const hasScript = spawnSync("script", ["--version"], { encoding: "utf8" }).status === 0;
const ttyTest = hasScript ? test : test.skip;

function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "metis-token-hint-"));
  const tokenFile = path.join(dir, "data dir", "setup-token");
  spawnSync("mkdir", ["-p", path.dirname(tokenFile)]);
  writeFileSync(tokenFile, `${TOKEN}\n`, { mode: 0o600 });
  const runner = path.join(dir, "run.sh");
  writeFileSync(runner, `#!/bin/bash\nnon_interactive="\${T_NON_INTERACTIVE:-0}"; dry_run="\${T_DRY_RUN:-0}"; no_token_print="\${T_NO_TOKEN_PRINT:-0}"\n${body("print_first_login_hint")}\nprint_first_login_hint "$1"\n`, { mode: 0o700 });
  return { dir, tokenFile, runner };
}

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: os.tmpdir(), ...extra } as unknown as NodeJS.ProcessEnv;
}

function runPlain(f: ReturnType<typeof fixture>, extra: Record<string, string> = {}) {
  return spawnSync("/bin/bash", [f.runner, f.tokenFile], { encoding: "utf8", env: env(extra) });
}

function runPty(f: ReturnType<typeof fixture>, extra: Record<string, string> = {}, redirectStdout = false) {
  const log = path.join(f.dir, "captured.log");
  const inner = redirectStdout ? `/bin/bash ${JSON.stringify(f.runner)} ${JSON.stringify(f.tokenFile)} > ${JSON.stringify(log)}` : `/bin/bash ${JSON.stringify(f.runner)} ${JSON.stringify(f.tokenFile)}`;
  const r = spawnSync("script", ["-qec", inner, "/dev/null"], { encoding: "utf8", env: env(extra) });
  return { terminal: r.stdout, log: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

test("setup token hint: non-interactive output always shows the command but never the token", () => {
  const f = fixture();
  try {
    const r = runPlain(f);
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 0);
    assert.match(out, /sudo cat /);
    assert.ok(out.includes("setup-token"));
    assert.ok(!out.includes(TOKEN));
    assert.match(out, /Setup token hint shown \(mode=command-only\)/);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

ttyTest("setup token hint: an interactive terminal receives the token with the one-time note", () => {
  const f = fixture();
  try {
    const { terminal } = runPty(f);
    assert.match(terminal, /sudo cat /);
    assert.ok(terminal.includes(TOKEN), "token must reach the terminal");
    assert.match(terminal, /one-time/);
    assert.match(terminal, /not written to logs/);
    assert.match(terminal, /Setup token hint shown \(mode=tty\)/);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

ttyTest("setup token hint: CI, --non-interactive, --dry-run and --no-token-print suppress the token on a terminal", () => {
  const f = fixture();
  try {
    const cases: Record<string, string>[] = [{ CI: "1" }, { T_NON_INTERACTIVE: "1" }, { T_DRY_RUN: "1" }, { T_NO_TOKEN_PRINT: "1" }];
    for (const extra of cases) {
      const { terminal } = runPty(f, extra);
      assert.match(terminal, /sudo cat /, JSON.stringify(extra));
      assert.ok(!terminal.includes(TOKEN), `token leaked for ${JSON.stringify(extra)}`);
      assert.match(terminal, /mode=command-only/);
    }
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

ttyTest("setup token hint: redirected stdout (logging or tee) never receives the token", () => {
  const f = fixture();
  try {
    const { log, terminal } = runPty(f, {}, true);
    assert.ok(!log.includes(TOKEN), "redirected output must not contain the token");
    assert.ok(!terminal.includes(TOKEN), "non-TTY stdout must suppress the token");
    assert.match(log, /sudo cat /);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("setup token hint: the installer wires the option, the final block and the public copy", () => {
  assert.match(source, /--no-token-print\s+Never print the first-setup token/);
  assert.match(source, /--no-token-print\) no_token_print=1; shift ;;/);
  assert.match(source, /^no_token_print=0$/m);
  assert.match(source, /print_first_login_hint "\$data_dir\/setup-token"/);
  assert.match(body("print_first_login_hint"), /> \/dev\/tty/);
  assert.ok(source.indexOf("\nprint_first_login_hint() {") < source.indexOf("\nread_tty_line() {"));
  assert.equal(publicSource, source, "public/install/linux.sh must match install/linux.sh");
});
