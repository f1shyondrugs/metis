import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Portability checks for the Docker installers. The static checks always run. The two checks that need
// Docker (and may pull images) only run with METIS_RUN_DOCKER_TESTS=1, like scripts/test-docker-image.sh.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const bashInstaller = read("install/docker.sh");
const psInstaller = read("install/docker.ps1");
const compose = read("docker/compose.yaml");

// Comment lines and the embedded compose file (YAML, not shell) are not shell code.
const shellCode = (source) => source
  .replace(/<<'METIS_COMPOSE_EOF'[\s\S]*?\nMETIS_COMPOSE_EOF\n/, "\n")
  .split("\n")
  .filter((line) => !/^\s*#/.test(line))
  .join("\n");

// The name as a command: at the start of a line, after a separator or a keyword, not inside a word.
const command = (name) => new RegExp(`(^\\s*|[;&|(]\\s*|\\b(then|do|else|if|while)\\s+)${name}(?=[\\s);&|]|$)`, "m");

const gnuOnly = {
  "date -d": /\bdate\s+(-\w+\s+)*(-d|--date)\b/,
  "sed -i": /\bsed\s+(-\w+\s+)*(-\w*i\b|--in-place)/,
  "readlink -f": /\breadlink\s+-\w*f/,
  "stat -c": /\bstat\s+(-c|--format|--printf)/,
  "df -B/--output": /\bdf\s[^|;\n]*\s(-B|--output)/,
  "grep -P": /\bgrep\s+(-\w+\s+)*(-\w*P|--perl-regexp)/,
  timeout: command("timeout"),
  "mktemp without template": /\bmktemp\b(?![^\n]*XXX)/,
  "/proc": /\/proc\//,
  free: command("free"),
  nproc: command("nproc"),
};

const bash4 = {
  "associative array": /\b(declare|local|typeset)\s+-[a-zA-Z]*A/,
  "case conversion": /\$\{[A-Za-z_]\w*(\[[^\]]*\])?(,,?|\^\^?)\}/,
  "mapfile/readarray/coproc": /\b(mapfile|readarray|coproc)\b/,
  "|&": /\|&/,
  "&>>": /&>>/,
  ";;&": /;;&/,
  "${var@Q}": /\$\{[A-Za-z_]\w*@[A-Za-z]\}/,
  "[[ -v": /\[\[\s+(!\s+)?-v\s/,
  "wait -n": /\bwait\s+-n\b/,
};

const offences = (source, rules) => Object.entries(rules)
  .filter(([, pattern]) => pattern.test(source))
  .map(([name]) => name);

test("the shell scanner catches GNU-only and Bash 4 lines", () => {
  const gnu = [
    "date -u -d yesterday", "sed -i 's/a/b/' file", "readlink -f x", "stat -c %s x", "df -Pk --output=avail /",
    "grep -qP x", "x=1; timeout 5 true", "tmp=\"$(mktemp -d)\"", "cat /proc/meminfo", "  free -m", "n=$(nproc)", "  then timeout 5 true",
  ];
  for (const line of gnu) assert.notDeepEqual(offences(line, gnuOnly), [], line);
  const newer = [
    "declare -A map", "echo ${name,,}", "mapfile -t lines", "a |& b", "a &>> log", "x) ;;& esac",
    "echo ${name@Q}", "[[ -v name ]]", "wait -n",
  ];
  for (const line of newer) assert.notDeepEqual(offences(line, bash4), [], line);
});

test("install/docker.sh uses no GNU-only tools and no Bash 4 syntax", () => {
  const code = shellCode(bashInstaller);
  assert.ok(!code.includes("metis-data:"), "compose heredoc must be stripped before scanning");
  assert.deepEqual(offences(code, gnuOnly), []);
  assert.deepEqual(offences(code, bash4), []);
});

test("install/docker.sh only calls ss on Linux", () => {
  const lines = shellCode(bashInstaller).split("\n");
  const calls = lines.flatMap((line, index) => (command("ss").test(line) ? [index] : []));
  assert.equal(calls.length, 1);
  assert.match(lines[calls[0] - 1], /"\$os" == Linux/);
});

test("install/docker.ps1 is published unchanged and embeds docker/compose.yaml", () => {
  assert.equal(read("public/install/docker.ps1"), psInstaller);
  const embedded = /\$ComposeYaml = @'\n([\s\S]*?)\n'@\n/.exec(psInstaller);
  assert.ok(embedded, "compose here-string not found");
  assert.equal(`${embedded[1]}\n`, compose);
});

test("install/docker.ps1 is plain ASCII with LF line endings and no BOM", () => {
  const bytes = readFileSync(path.join(root, "install/docker.ps1"));
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(bytes.indexOf(0x0d), -1, "carriage return");
  // Windows PowerShell 5.1 reads a script without BOM in the ANSI code page, so it has to stay ASCII.
  assert.equal(bytes.findIndex((byte) => byte > 0x7f), -1, "non-ASCII byte");
  assert.equal(bytes.at(-1), 0x0a);
});

test("install/docker.ps1 stays within Windows PowerShell 5.1 syntax", () => {
  const code = psInstaller.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
  for (const pattern of [/\?\?/, /\?\./, /\s\?\s/, /-Parallel\b/, /&&/, /\|\|/]) assert.doesNotMatch(code, pattern);
  assert.match(code, /^Set-StrictMode -Version 2$/m);
  assert.match(code, /^\$ErrorActionPreference = 'Stop'$/m);
});

test("no installer hardcodes a registry, an image or a domain", () => {
  const registries = /ghcr\.io|docker\.io|quay\.io|gcr\.io|azurecr\.io|amazonaws\.com|pkg\.dev|mcr\.microsoft\.com|registry\.gitlab\.com|github\.com|githubusercontent\.com/i;
  for (const source of [bashInstaller, psInstaller, compose]) {
    assert.doesNotMatch(source, registries);
    for (const [url] of source.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
      assert.match(url, /^https?:\/\/(docs\.docker\.com\/|127\.0\.0\.1|localhost|\$|%s)/);
    }
  }
  assert.match(bashInstaller, /^DEFAULT_IMAGE=""$/m);
  assert.match(psInstaller, /^\$DefaultImage = ''$/m);
});

test("install/docker.ps1 only prints the setup token command and never runs it", () => {
  const lines = psInstaller.split("\n").filter((line) => line.includes("metis-setup-token"));
  assert.ok(lines.length > 0);
  for (const line of lines) assert.match(line, /^\s*(#|Write-Host\s+')/);
});

const dockerSkip = process.env.METIS_RUN_DOCKER_TESTS === "1" ? false : "set METIS_RUN_DOCKER_TESTS=1 to run";

// Runs one throwaway container without network. The only mount is a read-only temporary directory.
function inContainer(kind, image, fill, args) {
  const name = `${process.env.METIS_DOCKER_TEST_PREFIX || "metis-installer-test"}-${kind}-${process.pid}`;
  const scratch = mkdtempSync(path.join(os.tmpdir(), "metis-docker-portability-"));
  try {
    chmodSync(scratch, 0o755);
    fill(scratch);
    const result = spawnSync("docker", [
      "run", "--rm", "--name", name, "--network", "none", "--memory", "2g", "--cpus", "2",
      "-v", `${scratch}:/scratch:ro`, image, ...args,
    ], { encoding: "utf8", timeout: 600_000 });
    // Only a run that was cut off can leave the container behind.
    if (result.error) spawnSync("docker", ["rm", "-f", name], { timeout: 60_000 });
    return { status: result.status, output: `${result.stdout}${result.stderr}${result.error ?? ""}` };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

test("install/docker.ps1 parses and behaves in PowerShell with a stubbed docker", { skip: dockerSkip }, () => {
  const result = inContainer("pwsh", "mcr.microsoft.com/powershell", (scratch) => {
    copyFileSync(path.join(root, "install/docker.ps1"), path.join(scratch, "docker.ps1"));
    for (const file of ["case.ps1", "test.ps1"]) {
      copyFileSync(path.join(root, "tests/fixtures/installer-docker-ps", file), path.join(scratch, file));
    }
  }, ["pwsh", "-NoProfile", "-NonInteractive", "-File", "/scratch/test.ps1"]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /OK parse/);
  assert.match(result.output, /FAILED=0/);
});

test("install/docker.sh parses and dry-runs under Bash 3.2", { skip: dockerSkip }, () => {
  const result = inContainer("bash32", "bash:3.2", (scratch) => {
    copyFileSync(path.join(root, "install/docker.sh"), path.join(scratch, "docker.sh"));
    mkdirSync(path.join(scratch, "bin"));
    writeFileSync(path.join(scratch, "bin/docker"), `#!/usr/bin/env bash
case "$1" in
  compose) [[ "$2" == version ]] && echo 5.4.0 ;;
  version) echo 29.7.2 ;;
  info) echo /tmp ;;
esac
exit 0
`, { mode: 0o755 });
    writeFileSync(path.join(scratch, "run.sh"), `set -e
[[ "$BASH_VERSION" == 3.2.* ]]
bash -n /scratch/docker.sh
PATH=/scratch/bin:$PATH HOME=/tmp bash /scratch/docker.sh --image registry.example.invalid/metis:1.0.0 --dry-run --dir /tmp/metis
echo BASH32_OK
`);
  }, ["bash", "/scratch/run.sh"]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /BASH32_OK/);
});
