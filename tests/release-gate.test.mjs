// Hermetic tests for scripts/release.sh: a throwaway repo plus a bare origin,
// with stub gh/pnpm/node so no network, no real build and no real tag is ever
// involved. Locks the release gate: clean master in sync with origin, every
// check green, --dry-run free of side effects.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseScript = path.join(repositoryRoot, "scripts", "release.sh");

function run(command, args, options) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function git(cwd, ...args) {
  const result = run("git", args, { cwd });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.output}`);
  return result.output.trim();
}

function createFixture(version = "9.9.9") {
  const root = mkdtempSync(path.join(tmpdir(), "metis-release-gate-"));
  const origin = path.join(root, "origin.git");
  const work = path.join(root, "work");
  const bin = path.join(root, "bin");
  const log = path.join(root, "calls.log");
  mkdirSync(bin);
  mkdirSync(path.join(work, "scripts"), { recursive: true });
  git(root, "init", "--bare", "--initial-branch=master", origin);
  git(work, "init", "--initial-branch=master");
  git(work, "config", "user.name", "Release Test");
  git(work, "config", "user.email", "release@example.invalid");
  git(work, "remote", "add", "origin", origin);
  writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "fixture", version }) + "\n");
  writeFileSync(path.join(work, "CHANGELOG.md"), `# Changelog\n\n## v${version} — 2026-12-11\n\n- fixture\n`);
  copyFileSync(releaseScript, path.join(work, "scripts", "release.sh"));
  // release.sh runs this through bash, so it is stubbed in the fixture repository, not on PATH.
  writeFileSync(
    path.join(work, "scripts", "verify-credential-staging.sh"),
    `echo "bash scripts/verify-credential-staging.sh" >> "${log}"\n[[ "\${FAIL_STEP:-}" != "credential-staging" ]]\n`,
  );
  git(work, "add", "-A");
  git(work, "commit", "-m", "Initial fixture");
  git(work, "push", "-u", "origin", "master");

  const stub = (name, body) => {
    const file = path.join(bin, name);
    writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(file, 0o755);
  };
  stub("gh", `case "$1 $2" in
  "auth status") exit 0 ;;
  "repo view") echo "fixture-owner/fixture" ;;
  "api user") echo "fixture-owner" ;;
  "release download")
    echo "gh $*" >> "${log}"
    while [[ $# -gt 0 && "$1" != "--dir" ]]; do shift; done
    cp "\${ASSETS_DIR:?}"/* "$2"/ ;;
  *) exit 3 ;;
esac`);
  // pnpm and node record every gate and can be told to fail one of them.
  const record = `echo "$(basename "$0") $*" >> "${log}"
if [[ -n "\${FAIL_STEP:-}" && "$*" == *"$FAIL_STEP"* ]]; then echo "stub failure: $FAIL_STEP" >&2; exit 1; fi
exit 0`;
  stub("pnpm", record);
  stub(
    "node",
    `if [[ "\${1:-}" == "-p" ]]; then exec "${process.execPath}" "$@"; fi\n${record}`,
  );
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GIT_TERMINAL_PROMPT: "0" };
  delete env.FAIL_STEP;
  return {
    root,
    work,
    log,
    env,
    release: (...args) => run("bash", ["scripts/release.sh", ...args], { cwd: work, env }),
    calls: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
    localTags: () => git(work, "tag", "--list"),
    remoteTags: () => git(root, "--git-dir", origin, "tag", "--list"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("dry run passes every gate in order and creates no tag", () => {
  const fixture = createFixture();
  try {
    const result = fixture.release("v9.9.9", "--dry-run");
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Dry run: every gate passed/);
    const calls = fixture.calls().trim().split("\n");
    assert.deepEqual(calls, [
      "pnpm -s typecheck",
      "pnpm -s test:architecture",
      "node scripts/list-unwired-tests.mjs",
      "bash scripts/verify-credential-staging.sh",
      "node --test tests/package-update.test.mjs tests/update-failure-modes.test.mjs tests/installer-preflight.test.mjs tests/release-gate.test.mjs",
      "pnpm exec tsx --test tests/release-manifest.test.ts tests/github-releases.test.ts tests/update-schedule.test.ts tests/installers.test.ts",
      "pnpm -s test:release",
      "pnpm -s build",
    ]);
    assert.equal(fixture.localTags(), "");
    assert.equal(fixture.remoteTags(), "");
  } finally {
    fixture.cleanup();
  }
});

test("a green release tags and pushes atomically, also for a prerelease", () => {
  const fixture = createFixture("9.9.9-rc.1");
  try {
    const result = fixture.release("v9.9.9-rc.1");
    assert.equal(result.status, 0, result.output);
    assert.equal(fixture.localTags(), "v9.9.9-rc.1");
    assert.equal(fixture.remoteTags(), "v9.9.9-rc.1");
  } finally {
    fixture.cleanup();
  }
});

test("a failing gate stops the release before any tag or push", () => {
  for (const step of ["typecheck", "test:architecture", "list-unwired-tests", "package-update", "release-manifest", "test:release", "build"]) {
    const fixture = createFixture();
    try {
      fixture.env.FAIL_STEP = step;
      const result = fixture.release("v9.9.9");
      assert.equal(result.status, 1, `${step}: ${result.output}`);
      assert.match(result.output, /Release gate failed/);
      assert.match(result.output, /No tag was created and nothing was pushed/);
      assert.equal(fixture.localTags(), "", step);
      assert.equal(fixture.remoteTags(), "", step);
    } finally {
      fixture.cleanup();
    }
  }
});

test("a gate failure stops later gates from running", () => {
  const fixture = createFixture();
  try {
    fixture.env.FAIL_STEP = "typecheck";
    fixture.release("v9.9.9");
    assert.equal(fixture.calls().trim(), "pnpm -s typecheck");
  } finally {
    fixture.cleanup();
  }
});

test("a failing credential staging check stops the release before the build", () => {
  const fixture = createFixture();
  try {
    fixture.env.FAIL_STEP = "credential-staging";
    const result = fixture.release("v9.9.9");
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Release gate failed: credential staging closure/);
    assert.ok(fixture.calls().trim().endsWith("bash scripts/verify-credential-staging.sh"));
    assert.equal(fixture.localTags(), "");
    assert.equal(fixture.remoteTags(), "");
  } finally {
    fixture.cleanup();
  }
});

test("refuses to release from a branch other than master", () => {
  const fixture = createFixture();
  try {
    git(fixture.work, "checkout", "-b", "feature");
    const result = fixture.release("v9.9.9");
    assert.equal(result.status, 2, result.output);
    assert.match(result.output, /master only/);
    assert.equal(fixture.calls(), "");
    git(fixture.work, "checkout", "--detach");
    const detached = fixture.release("v9.9.9");
    assert.equal(detached.status, 2, detached.output);
    assert.match(detached.output, /detached HEAD/);
  } finally {
    fixture.cleanup();
  }
});

test("refuses a dirty working tree", () => {
  const fixture = createFixture();
  try {
    writeFileSync(path.join(fixture.work, "scratch.txt"), "dirty\n");
    const result = fixture.release("v9.9.9");
    assert.equal(result.status, 2, result.output);
    assert.match(result.output, /must be clean/);
    assert.equal(fixture.calls(), "");
  } finally {
    fixture.cleanup();
  }
});

test("refuses when master is not in sync with origin/master", () => {
  const fixture = createFixture();
  try {
    writeFileSync(path.join(fixture.work, "local.txt"), "ahead\n");
    git(fixture.work, "add", "-A");
    git(fixture.work, "commit", "-m", "Local only commit");
    const ahead = fixture.release("v9.9.9", "--dry-run");
    assert.equal(ahead.status, 2, ahead.output);
    assert.match(ahead.output, /not in sync with origin\/master/);

    git(fixture.work, "push", "origin", "master");
    git(fixture.work, "reset", "--hard", "HEAD~1");
    const behind = fixture.release("v9.9.9", "--dry-run");
    assert.equal(behind.status, 2, behind.output);
    assert.match(behind.output, /not in sync with origin\/master/);
    assert.equal(fixture.calls(), "");
    assert.equal(fixture.remoteTags(), "");
  } finally {
    fixture.cleanup();
  }
});

test("refuses an invalid tag, a version mismatch and an existing tag", () => {
  const fixture = createFixture();
  try {
    const invalid = fixture.release("9.9.9");
    assert.equal(invalid.status, 2, invalid.output);
    assert.match(invalid.output, /Invalid release tag/);

    const mismatch = fixture.release("v1.2.3");
    assert.equal(mismatch.status, 2, mismatch.output);
    assert.match(mismatch.output, /package\.json is 9\.9\.9/);

    git(fixture.work, "tag", "v9.9.9");
    const existing = fixture.release("v9.9.9");
    assert.equal(existing.status, 2, existing.output);
    assert.match(existing.output, /already exists/);
    assert.equal(fixture.calls(), "");
    assert.equal(fixture.remoteTags(), "");
  } finally {
    fixture.cleanup();
  }
});

test("refuses unknown options and a missing tag; help succeeds", () => {
  const fixture = createFixture();
  try {
    assert.equal(fixture.release().status, 2);
    assert.equal(fixture.release("v9.9.9", "--force").status, 2);
    const help = fixture.release("--help");
    assert.equal(help.status, 0, help.output);
    assert.match(help.output, /--dry-run/);
  } finally {
    fixture.cleanup();
  }
});

test("a gate that modifies tracked files aborts the release", () => {
  const fixture = createFixture();
  try {
    // The stub pnpm rewrites a tracked file during the build gate.
    writeFileSync(
      path.join(fixture.root, "bin", "pnpm"),
      `#!/usr/bin/env bash\necho "pnpm $*" >> "${fixture.log}"\nif [[ "$*" == *build* ]]; then echo changed >> package.json; fi\nexit 0\n`,
    );
    chmodSync(path.join(fixture.root, "bin", "pnpm"), 0o755);
    const result = fixture.release("v9.9.9");
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /modified tracked files/);
    assert.equal(fixture.localTags(), "");
    assert.equal(fixture.remoteTags(), "");
  } finally {
    fixture.cleanup();
  }
});

test("the next-env.d.ts rewrite of the build does not abort the release", () => {
  const fixture = createFixture();
  try {
    writeFileSync(path.join(fixture.work, "next-env.d.ts"), "committed\n");
    git(fixture.work, "add", "next-env.d.ts");
    git(fixture.work, "commit", "-m", "Track next-env.d.ts");
    git(fixture.work, "push", "origin", "master");
    writeFileSync(
      path.join(fixture.root, "bin", "pnpm"),
      `#!/usr/bin/env bash\nif [[ "$*" == "-s build" ]]; then echo rewritten > next-env.d.ts; fi\nexit 0\n`,
    );
    chmodSync(path.join(fixture.root, "bin", "pnpm"), 0o755);
    const result = fixture.release("v9.9.9", "--dry-run");
    assert.equal(result.status, 0, result.output);
    assert.equal(readFileSync(path.join(fixture.work, "next-env.d.ts"), "utf8"), "committed\n");
  } finally {
    fixture.cleanup();
  }
});

test("a stable release needs its CHANGELOG section, a prerelease does not", () => {
  const fixture = createFixture();
  try {
    writeFileSync(path.join(fixture.work, "CHANGELOG.md"), "# Changelog\n\n## v1.0.0 — 2026-01-01\n");
    git(fixture.work, "commit", "-am", "Drop the changelog section");
    git(fixture.work, "push", "origin", "master");
    const stable = fixture.release("v9.9.9", "--dry-run");
    assert.equal(stable.status, 2, stable.output);
    assert.match(stable.output, /CHANGELOG\.md has no/);
    assert.equal(fixture.calls(), "");
  } finally {
    fixture.cleanup();
  }
  const prerelease = createFixture("9.9.9-rc.2");
  try {
    writeFileSync(path.join(prerelease.work, "CHANGELOG.md"), "# Changelog\n");
    git(prerelease.work, "commit", "-am", "No changelog section");
    git(prerelease.work, "push", "origin", "master");
    const result = prerelease.release("v9.9.9-rc.2", "--dry-run");
    assert.equal(result.status, 0, result.output);
  } finally {
    prerelease.cleanup();
  }
});

const dockerDigest = `sha256:${"a".repeat(64)}`;

// Builds the two release assets the way docker-image.yml does, with the real stamp script.
function dockerAssets(fixture, { imageTag = "v9.9.9", listDigest = dockerDigest } = {}) {
  const dir = path.join(fixture.root, "assets");
  mkdirSync(dir);
  for (const [source, asset] of [["docker.sh", "metis-docker.sh"], ["docker.ps1", "metis-docker.ps1"]]) {
    const stamped = run("bash", [
      path.join(repositoryRoot, "scripts", "stamp-docker-installer.sh"),
      `registry.example.invalid/acme/metis:${imageTag}@${dockerDigest}`,
      path.join(repositoryRoot, "install", source),
      path.join(dir, asset),
    ]);
    assert.equal(stamped.status, 0, stamped.output);
  }
  writeFileSync(
    path.join(dir, "metis-docker-v9.9.9.digests.txt"),
    ["amd64", "arm64"].map((arch) => `sha256:${"b".repeat(64)} linux/${arch} ${listDigest}\n`).join(""),
  );
  for (const name of ["metis-docker.sh", "metis-docker.ps1", "metis-docker-v9.9.9.digests.txt"]) {
    const sum = createHash("sha256").update(readFileSync(path.join(dir, name))).digest("hex");
    writeFileSync(path.join(dir, `${name}.sha256`), `${sum}  ${name}\n`);
  }
  fixture.env.ASSETS_DIR = dir;
  return dir;
}

test("--check-docker accepts matching assets and neither runs gates nor changes tags", () => {
  const fixture = createFixture();
  try {
    dockerAssets(fixture);
    for (const extra of [[], ["--dry-run"]]) {
      const result = fixture.release("v9.9.9", "--check-docker", ...extra);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /\[release-docker\] OK image=registry\.example\.invalid\/acme\/metis:v9\.9\.9@sha256:/);
    }
    assert.match(fixture.calls(), /^(gh release download v9\.9\.9 .*\n){2}$/);
    assert.equal(fixture.localTags(), "");
    assert.equal(fixture.remoteTags(), "");
  } finally {
    fixture.cleanup();
  }
});

test("--check-docker fails on missing, altered or mismatching container assets", () => {
  const cases = [
    ["DOCKER_ASSET_MISSING", {}, (dir) => rmSync(path.join(dir, "metis-docker.sh.sha256"))],
    ["DOCKER_CHECKSUM", {}, (dir) => writeFileSync(path.join(dir, "metis-docker.sh"), "altered\n")],
    ["DOCKER_TAG_MISMATCH", { imageTag: "v9.9.8" }, () => {}],
    ["DOCKER_DIGEST_MISMATCH", { listDigest: `sha256:${"c".repeat(64)}` }, () => {}],
    ["DOCKER_ASSET_MISSING", {}, (dir) => rmSync(path.join(dir, "metis-docker.ps1"))],
    ["DOCKER_ASSET_MISSING", {}, (dir) => rmSync(path.join(dir, "metis-docker.ps1.sha256"))],
    ["DOCKER_CHECKSUM", {}, (dir) => writeFileSync(path.join(dir, "metis-docker.ps1"), "altered\n")],
    // A correctly checksummed Windows installer that was stamped with another image.
    ["DOCKER_INSTALLER_MISMATCH", {}, (dir) => {
      const file = path.join(dir, "metis-docker.ps1");
      const other = readFileSync(file, "utf8").replace(dockerDigest, `sha256:${"d".repeat(64)}`);
      writeFileSync(file, other);
      writeFileSync(`${file}.sha256`, `${createHash("sha256").update(other).digest("hex")}  metis-docker.ps1\n`);
    }],
  ];
  for (const [code, options, damage] of cases) {
    const fixture = createFixture();
    try {
      damage(dockerAssets(fixture, options));
      const result = fixture.release("v9.9.9", "--check-docker");
      assert.equal(result.status, 1, `${code}: ${result.output}`);
      assert.match(result.output, new RegExp(`ERROR ${code}:`));
    } finally {
      fixture.cleanup();
    }
  }
});
