import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  checkForUpdate,
  commitChannelUpdateAvailable,
  compareReleaseVersions,
  fetchCommitBySha,
  fetchLatestCommit,
  fetchLatestRelease,
  fetchReleaseByTag,
  formatUpdateInstalledLabel,
  githubRepoFromRemoteUrl,
  isReleaseNewer,
  listUpdateVersions,
  loadLocalUpdateIdentity,
  resetLatestReleaseCache,
  sameGitSha,
  type GithubRelease,
} from "../server/updates/github-releases";

const execFileAsync = promisify(execFile);

const release = (tag: string, commit?: string): GithubRelease => ({
  tag_name: tag,
  target_commitish: commit,
});

test("a different release tag is treated as an available update", () => {
  assert.equal(isReleaseNewer(release("v1.4.0"), "v1.3.2"), true);
  assert.equal(isReleaseNewer(release("1.4.0"), "v1.4.0"), false);
  assert.equal(isReleaseNewer(release("v1.4.0", "abc123"), "abc123"), false);
});

test("unknown, commit, or empty current refs do not claim a stable update", () => {
  assert.equal(isReleaseNewer(release("v1.4.0"), "unknown"), false);
  assert.equal(isReleaseNewer(release("v1.4.0", "abc123"), "abc123"), false);
  assert.equal(isReleaseNewer(release("v1.4.0"), ""), false);
});

test("compares release versions instead of tag strings", () => {
  assert.equal(compareReleaseVersions("v1.10.0", "v1.9.9"), 1);
  assert.equal(compareReleaseVersions("v1.2.3", "v1.2.3"), 0);
  assert.equal(compareReleaseVersions("v1.2.3-rc.1", "v1.2.3"), -1);
  assert.equal(compareReleaseVersions("v1.2.4", "v1.2.3"), 1);
});

test("orders numeric prerelease identifiers numerically (rc.2 < rc.10)", () => {
  assert.equal(compareReleaseVersions("v1.2.3-rc.10", "v1.2.3-rc.2"), 1);
  assert.equal(compareReleaseVersions("v1.2.3-rc.2", "v1.2.3-rc.10"), -1);
  assert.equal(compareReleaseVersions("v1.2.3-rc.1", "v1.2.3-rc.2"), -1);
  assert.equal(compareReleaseVersions("v1.2.3-rc.10", "v1.2.3-rc.10"), 0);
  // SemVer: numeric identifiers sort below alphanumeric ones, and a longer
  // identifier list wins when all shared identifiers are equal.
  assert.equal(compareReleaseVersions("v1.2.3-1", "v1.2.3-rc"), -1);
  assert.equal(compareReleaseVersions("v1.2.3-rc", "v1.2.3-1"), 1);
  assert.equal(compareReleaseVersions("v1.2.3-rc.1", "v1.2.3-rc"), 1);
  assert.equal(isReleaseNewer(release("v1.2.3-rc.10"), "v1.2.3-rc.2"), true);
  assert.equal(isReleaseNewer(release("v1.2.3-rc.2"), "v1.2.3-rc.10"), false);
});

test("stable channel does not report the same release for a development checkout", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-test-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  try {
    await mkdir(`${root}/.next`, { recursive: true });
    await writeFile(`${root}/package.json`, JSON.stringify({ version: "1.0.0" }));
    await writeFile(`${root}/.next/release-manifest.json`, JSON.stringify({
      schemaVersion: 1, version: "1.0.0", packageVersion: "1.0.0", tag: null,
      commit: "abc123", channel: "development", isRelease: false, builtAt: new Date().toISOString(),
    }));
    process.env.NEXT_DIST_DIR = ".next";
    const result = await checkForUpdate(root, async () => new Response(JSON.stringify({
      tag_name: "v1.0.0", name: "v1.0.0", draft: false, prerelease: false,
    }), { status: 200 }));
    assert.equal(result.status, "up-to-date");
    assert.equal(result.updateAvailable, false);
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    await rm(root, { recursive: true, force: true });
  }
});

test("commit channel reports a newer master commit", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-test-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  try {
    await mkdir(`${root}/.next`, { recursive: true });
    await writeFile(`${root}/package.json`, JSON.stringify({ version: "1.0.0" }));
    await writeFile(`${root}/.next/release-manifest.json`, JSON.stringify({
      schemaVersion: 1, version: "1.0.0", packageVersion: "1.0.0", tag: null,
      commit: "abc123", channel: "development", isRelease: false, builtAt: new Date().toISOString(),
    }));
    process.env.NEXT_DIST_DIR = ".next";
    const result = await checkForUpdate(root, async () => new Response(JSON.stringify({
      sha: "def456", html_url: "https://github.com/f1shyondrugs/metis-ai/commit/def456",
      commit: { message: "new work" },
    }), { status: 200 }), "commits");
    assert.equal(result.status, "commit-available");
    assert.equal(result.latestCommit, "def456");
    assert.equal(result.updateAvailable, true);
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    await rm(root, { recursive: true, force: true });
  }
});

const LIVE_SHA = "06c388caeb37eb4ba6e459ec0b051e0445e11b4f";
const STALE_SHA = "a8344f452dd694072b49c93b83a43b8c729848de";

test("sameGitSha matches full and abbreviated SHAs", () => {
  assert.equal(sameGitSha(LIVE_SHA, "06c388caeb37"), true);
  assert.equal(sameGitSha(LIVE_SHA, STALE_SHA), false);
  assert.equal(sameGitSha("1.0.0", LIVE_SHA), false);
});

test("commit channel stays current when checkout HEAD already matches latest", () => {
  assert.equal(commitChannelUpdateAvailable(LIVE_SHA, STALE_SHA, LIVE_SHA), false);
  assert.equal(commitChannelUpdateAvailable(LIVE_SHA, STALE_SHA, STALE_SHA), true);
  assert.equal(commitChannelUpdateAvailable(LIVE_SHA, LIVE_SHA, null), false);
  assert.equal(commitChannelUpdateAvailable(LIVE_SHA, LIVE_SHA, STALE_SHA), true);
});

test("commit channel installed label uses the SHA, not package version", () => {
  assert.equal(formatUpdateInstalledLabel("commits", LIVE_SHA, "1.0.0"), "06c388caeb37");
  assert.equal(formatUpdateInstalledLabel("releases", LIVE_SHA, "1.0.0"), "1.0.0");
});

test("commit channel is current when git HEAD matches latest even if the slot manifest is stale", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-head-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  const previousGithubSha = process.env.GITHUB_SHA;
  const previousReleaseCommit = process.env.METIS_RELEASE_COMMIT;
  try {
    delete process.env.GITHUB_SHA;
    delete process.env.METIS_RELEASE_COMMIT;
    await execFileAsync("git", ["init"], { cwd: root });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await execFileAsync("git", ["config", "user.name", "test"], { cwd: root });
    await writeFile(`${root}/README.md`, "head match\n");
    await execFileAsync("git", ["add", "README.md"], { cwd: root });
    await execFileAsync("git", ["commit", "-m", "init"], { cwd: root });
    const head = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    await mkdir(`${root}/.next`, { recursive: true });
    await writeFile(`${root}/package.json`, JSON.stringify({ version: "1.0.0" }));
    await writeFile(`${root}/.next/release-manifest.json`, JSON.stringify({
      schemaVersion: 1, version: "1.0.0", packageVersion: "1.0.0", tag: null,
      commit: STALE_SHA, channel: "development", isRelease: false, builtAt: new Date().toISOString(),
    }));
    process.env.NEXT_DIST_DIR = ".next";
    const result = await checkForUpdate(root, async () => new Response(JSON.stringify({
      sha: head, html_url: `https://github.com/f1shyondrugs/metis-ai/commit/${head}`,
      commit: { message: "already checked out" },
    }), { status: 200 }), "commits");
    assert.equal(result.updateAvailable, false);
    assert.equal(result.status, "up-to-date");
    assert.equal(sameGitSha(result.currentRef, head), true);
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    if (previousGithubSha === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previousGithubSha;
    if (previousReleaseCommit === undefined) delete process.env.METIS_RELEASE_COMMIT;
    else process.env.METIS_RELEASE_COMMIT = previousReleaseCommit;
    await rm(root, { recursive: true, force: true });
  }
});

test("commit channel is behind when git HEAD is stale even if the slot manifest matches latest", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-behind-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  const previousGithubSha = process.env.GITHUB_SHA;
  const previousReleaseCommit = process.env.METIS_RELEASE_COMMIT;
  try {
    delete process.env.GITHUB_SHA;
    delete process.env.METIS_RELEASE_COMMIT;
    await execFileAsync("git", ["init"], { cwd: root });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await execFileAsync("git", ["config", "user.name", "test"], { cwd: root });
    await writeFile(`${root}/README.md`, "behind\n");
    await execFileAsync("git", ["add", "README.md"], { cwd: root });
    await execFileAsync("git", ["commit", "-m", "init"], { cwd: root });
    const head = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    await mkdir(`${root}/.next`, { recursive: true });
    await writeFile(`${root}/package.json`, JSON.stringify({ version: "1.0.0" }));
    await writeFile(`${root}/.next/release-manifest.json`, JSON.stringify({
      schemaVersion: 1, version: "1.0.0", packageVersion: "1.0.0", tag: null,
      commit: LIVE_SHA, channel: "development", isRelease: false, builtAt: new Date().toISOString(),
    }));
    process.env.NEXT_DIST_DIR = ".next";
    const result = await checkForUpdate(root, async () => new Response(JSON.stringify({
      sha: LIVE_SHA, html_url: `https://github.com/f1shyondrugs/metis-ai/commit/${LIVE_SHA}`,
      commit: { message: "newer origin" },
    }), { status: 200 }), "commits");
    assert.equal(result.updateAvailable, true);
    assert.equal(result.status, "commit-available");
    assert.equal(sameGitSha(result.currentRef, head), true);
    assert.equal(sameGitSha(result.latestCommit, LIVE_SHA), true);
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    if (previousGithubSha === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previousGithubSha;
    if (previousReleaseCommit === undefined) delete process.env.METIS_RELEASE_COMMIT;
    else process.env.METIS_RELEASE_COMMIT = previousReleaseCommit;
    await rm(root, { recursive: true, force: true });
  }
});

test("listUpdateVersions marks the current tag and commit", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-list-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  const previousGithubSha = process.env.GITHUB_SHA;
  const previousReleaseCommit = process.env.METIS_RELEASE_COMMIT;
  try {
    delete process.env.GITHUB_SHA;
    delete process.env.METIS_RELEASE_COMMIT;
    await mkdir(`${root}/.next`, { recursive: true });
    await writeFile(`${root}/package.json`, JSON.stringify({ version: "1.0.5" }));
    await writeFile(`${root}/.next/release-manifest.json`, JSON.stringify({
      schemaVersion: 1, version: "1.0.5", packageVersion: "1.0.5", tag: "v1.0.5",
      commit: LIVE_SHA, channel: "stable", isRelease: true, builtAt: new Date().toISOString(),
    }));
    process.env.NEXT_DIST_DIR = ".next";
    process.env.METIS_RELEASE_COMMIT = LIVE_SHA;
    const listed = await listUpdateVersions(root, async (url) => {
      const href = String(url);
      if (href.includes("/releases?")) {
        return new Response(JSON.stringify([
          { tag_name: "v1.0.5", name: "Metis 1.0.5", body: "Latest notes", html_url: "https://github.com/f1shyondrugs/metis-ai/releases/tag/v1.0.5", published_at: "2026-09-12T00:00:00Z", draft: false, prerelease: false },
          { tag_name: "v1.0.4", name: "Metis 1.0.4", body: "Older notes", html_url: "https://github.com/f1shyondrugs/metis-ai/releases/tag/v1.0.4", published_at: "2026-09-01T00:00:00Z", draft: false, prerelease: false },
        ]), { status: 200 });
      }
      return new Response(JSON.stringify([
        { sha: LIVE_SHA, html_url: `https://github.com/f1shyondrugs/metis-ai/commit/${LIVE_SHA}`, commit: { message: "keep installer updates alive\n\nDetails here.", author: { name: "f1shy", date: "2026-09-13T20:00:00Z" } } },
        { sha: STALE_SHA, html_url: `https://github.com/f1shyondrugs/metis-ai/commit/${STALE_SHA}`, commit: { message: "older work" } },
      ]), { status: 200 });
    });
    assert.equal(listed.releases[0]?.current, true);
    assert.equal(listed.releases[1]?.current, false);
    assert.equal(listed.commits[0]?.current, true);
    assert.equal(listed.commits[0]?.title, "keep installer updates alive");
    assert.equal(listed.commits[0]?.body, "Details here.");
    assert.equal(listed.commits[1]?.current, false);
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    if (previousGithubSha === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previousGithubSha;
    if (previousReleaseCommit === undefined) delete process.env.METIS_RELEASE_COMMIT;
    else process.env.METIS_RELEASE_COMMIT = previousReleaseCommit;
    await rm(root, { recursive: true, force: true });
  }
});

test("installed label falls back to the package version instead of unknown", () => {
  assert.equal(formatUpdateInstalledLabel("commits", "unknown", "1.0.9"), "1.0.9");
  assert.equal(formatUpdateInstalledLabel("commits", "", "1.0.9"), "1.0.9");
  assert.equal(githubRepoFromRemoteUrl("https://github.com/f1shyondrugs/metis.git"), "f1shyondrugs/metis");
  assert.equal(githubRepoFromRemoteUrl("git@github.com:f1shyondrugs/metis.git"), "f1shyondrugs/metis");
});

test("local identity keeps the git SHA when GitHub is unavailable", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-local-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  const previousGithubSha = process.env.GITHUB_SHA;
  const previousReleaseCommit = process.env.METIS_RELEASE_COMMIT;
  try {
    delete process.env.GITHUB_SHA;
    delete process.env.METIS_RELEASE_COMMIT;
    await execFileAsync("git", ["init"], { cwd: root });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await execFileAsync("git", ["config", "user.name", "test"], { cwd: root });
    await writeFile(`${root}/README.md`, "local identity\n");
    await execFileAsync("git", ["add", "README.md"], { cwd: root });
    await execFileAsync("git", ["commit", "-m", "init"], { cwd: root });
    const head = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    await mkdir(`${root}/.next`, { recursive: true });
    await writeFile(`${root}/package.json`, JSON.stringify({ version: "1.0.9" }));
    await writeFile(`${root}/.next/release-manifest.json`, JSON.stringify({
      schemaVersion: 1, version: "1.0.9", packageVersion: "1.0.9", tag: null,
      commit: head, channel: "development", isRelease: false, builtAt: new Date().toISOString(),
    }));
    process.env.NEXT_DIST_DIR = ".next";
    const identity = await loadLocalUpdateIdentity(root);
    assert.equal(sameGitSha(identity.currentRef, head), true);
    const listed = await listUpdateVersions(root, async () => new Response("rate limit", { status: 403 }));
    assert.equal(listed.commits[0]?.sha, head);
    assert.equal(listed.commits[0]?.current, true);
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    if (previousGithubSha === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previousGithubSha;
    if (previousReleaseCommit === undefined) delete process.env.METIS_RELEASE_COMMIT;
    else process.env.METIS_RELEASE_COMMIT = previousReleaseCommit;
    await rm(root, { recursive: true, force: true });
  }
});

test("commit channel does not offer an update that would move HEAD backwards", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-ahead-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  const previousGithubSha = process.env.GITHUB_SHA;
  const previousReleaseCommit = process.env.METIS_RELEASE_COMMIT;
  try {
    delete process.env.GITHUB_SHA;
    delete process.env.METIS_RELEASE_COMMIT;
    await execFileAsync("git", ["init"], { cwd: root });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await execFileAsync("git", ["config", "user.name", "test"], { cwd: root });
    await writeFile(`${root}/README.md`, "first\n");
    await execFileAsync("git", ["add", "README.md"], { cwd: root });
    await execFileAsync("git", ["commit", "-m", "first"], { cwd: root });
    const parent = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    await writeFile(`${root}/README.md`, "second\n");
    await execFileAsync("git", ["commit", "-am", "second"], { cwd: root });
    const head = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    await mkdir(`${root}/.next`, { recursive: true });
    await writeFile(`${root}/package.json`, JSON.stringify({ version: "1.0.9" }));
    await writeFile(`${root}/.next/release-manifest.json`, JSON.stringify({
      schemaVersion: 1, version: "1.0.9", packageVersion: "1.0.9", tag: null,
      commit: head, channel: "development", isRelease: false, builtAt: new Date().toISOString(),
    }));
    process.env.NEXT_DIST_DIR = ".next";
    const result = await checkForUpdate(root, async () => new Response(JSON.stringify({
      sha: parent, html_url: `https://github.com/f1shyondrugs/metis/commit/${parent}`,
      commit: { message: "older github view" },
    }), { status: 200 }), "commits");
    assert.equal(result.updateAvailable, false);
    assert.equal(result.status, "up-to-date");
    assert.equal(sameGitSha(result.currentRef, head), true);
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    if (previousGithubSha === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previousGithubSha;
    if (previousReleaseCommit === undefined) delete process.env.METIS_RELEASE_COMMIT;
    else process.env.METIS_RELEASE_COMMIT = previousReleaseCommit;
    await rm(root, { recursive: true, force: true });
  }
});

// --- GitHub failure messages -------------------------------------------------
// Every failure shown in the update dialog must say what failed, why, and what to do.

type Fetcher = typeof fetch;

async function withGithubEnv<T>(token: string | undefined, run: () => Promise<T>): Promise<T> {
  const previous = { GITHUB_TOKEN: process.env.GITHUB_TOKEN, GH_TOKEN: process.env.GH_TOKEN };
  delete process.env.GH_TOKEN;
  if (token === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = token;
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const respond = (status: number, headers: Record<string, string> = {}): Fetcher =>
  (async () => new Response("{}", { status, headers })) as Fetcher;

const offline = (): Fetcher =>
  (async () => {
    throw Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.example.invalid"), { code: "ENOTFOUND" }),
    });
  }) as Fetcher;

async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  assert.fail("expected the lookup to reject");
}

test("a GitHub rate limit names the limit, the reset time and the token remedy", async () => {
  await withGithubEnv(undefined, async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 600);
    resetLatestReleaseCache();
    const limited429 = await messageOf(fetchLatestRelease(respond(429, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset })));
    assert.match(limited429, /rate limit/i);
    assert.match(limited429, /HTTP 429/);
    assert.match(limited429, /resets at \d{4}-\d{2}-\d{2}T/);
    assert.match(limited429, /GITHUB_TOKEN/);
    resetLatestReleaseCache();
    const limited403 = await messageOf(fetchLatestRelease(respond(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset })));
    assert.match(limited403, /rate limit/i);
    assert.match(limited403, /HTTP 403/);
    resetLatestReleaseCache();
    const retryAfter = await messageOf(fetchLatestRelease(respond(403, { "retry-after": "90" })));
    assert.match(retryAfter, /rate limit/i);
    assert.match(retryAfter, /minute|second/i);
  });
});

test("a plain GitHub 403 is reported as a refusal, not as a rate limit", async () => {
  await withGithubEnv(undefined, async () => {
    resetLatestReleaseCache();
    const message = await messageOf(fetchLatestRelease(respond(403)));
    assert.match(message, /refused/i);
    assert.match(message, /HTTP 403/);
    assert.doesNotMatch(message, /rate limit reached/i);
  });
});

test("a rejected GitHub token is named without ever printing the token", async () => {
  const secret = "ghp_secret_value_xyz";
  await withGithubEnv(secret, async () => {
    resetLatestReleaseCache();
    const message = await messageOf(fetchLatestRelease(respond(401)));
    assert.match(message, /rejected/i);
    assert.match(message, /GITHUB_TOKEN/);
    assert.doesNotMatch(message, new RegExp(secret));
  });
});

test("a GitHub outage is distinguished from a problem with this installation", async () => {
  await withGithubEnv(undefined, async () => {
    for (const status of [500, 502, 503]) {
      resetLatestReleaseCache();
      const message = await messageOf(fetchLatestRelease(respond(status)));
      assert.match(message, /temporarily unavailable/i);
      assert.match(message, new RegExp(`HTTP ${status}`));
      assert.match(message, /try again/i);
    }
  });
});

test("a missing latest release says that no release has been published", async () => {
  await withGithubEnv(undefined, async () => {
    resetLatestReleaseCache();
    const message = await messageOf(fetchLatestRelease(respond(404)));
    assert.match(message, /no published release/i);
    assert.match(message, /HTTP 404/);
  });
});

test("an unreachable GitHub (offline, DNS, proxy) names the cause and the fix", async () => {
  await withGithubEnv(undefined, async () => {
    resetLatestReleaseCache();
    const message = await messageOf(fetchLatestRelease(offline()));
    assert.match(message, /Could not reach GitHub/);
    assert.match(message, /ENOTFOUND/);
    assert.match(message, /internet connection/i);
    assert.match(message, /proxy/i);
  });
});

test("a network failure message never leaks the configured GitHub token", async () => {
  const secret = "ghp_secret_value_xyz";
  await withGithubEnv(secret, async () => {
    resetLatestReleaseCache();
    const leaking: Fetcher = (async () => {
      throw new Error(`proxy refused Authorization: Bearer ${secret}`);
    }) as Fetcher;
    const message = await messageOf(fetchLatestRelease(leaking));
    assert.match(message, /Could not reach GitHub/);
    assert.doesNotMatch(message, new RegExp(secret));
  });
});

test("every GitHub request carries a timeout signal so a stalled network cannot hang the dialog", async () => {
  await withGithubEnv(undefined, async () => {
    const signals: unknown[] = [];
    const recording: Fetcher = (async (_url: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      return new Response("{}", { status: 503 });
    }) as Fetcher;
    resetLatestReleaseCache();
    await messageOf(fetchLatestRelease(recording));
    await messageOf(fetchReleaseByTag("v1.0.0", recording));
    await messageOf(fetchCommitBySha("0123456789abcdef0123456789abcdef01234567", recording));
    await messageOf(fetchLatestCommit(recording));
    assert.equal(signals.length, 4);
    for (const signal of signals) assert.ok(signal instanceof AbortSignal);
  });
});

test("a timed out GitHub request is described as a timeout, not as a raw abort", async () => {
  await withGithubEnv(undefined, async () => {
    resetLatestReleaseCache();
    const timedOut: Fetcher = (async () => {
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    }) as Fetcher;
    const message = await messageOf(fetchLatestRelease(timedOut));
    assert.match(message, /Could not reach GitHub/);
    assert.match(message, /timed out/i);
  });
});

test("tag and commit lookups keep 'not found' for a real 404 and explain every other status", async () => {
  await withGithubEnv(undefined, async () => {
    assert.match(await messageOf(fetchReleaseByTag("v9.9.9", respond(404))), /v9\.9\.9 was not found \(HTTP 404\)/);
    assert.match(await messageOf(fetchReleaseByTag("v9.9.9", respond(429, { "x-ratelimit-remaining": "0" }))), /rate limit/i);
    assert.match(await messageOf(fetchReleaseByTag("v9.9.9", offline())), /Could not reach GitHub/);
    const sha = "0123456789abcdef0123456789abcdef01234567";
    assert.match(await messageOf(fetchCommitBySha(sha, respond(404))), /0123456789ab was not found \(HTTP 404\)/);
    assert.match(await messageOf(fetchCommitBySha(sha, respond(403, { "x-ratelimit-remaining": "0" }))), /rate limit/i);
    assert.match(await messageOf(fetchCommitBySha(sha, respond(502))), /temporarily unavailable/i);
  });
});

test("the latest commit lookup explains failures without a checkout", async () => {
  await withGithubEnv(undefined, async () => {
    assert.match(await messageOf(fetchLatestCommit(respond(503))), /temporarily unavailable/i);
    assert.match(await messageOf(fetchLatestCommit(offline())), /Could not reach GitHub/);
    assert.match(await messageOf(fetchLatestCommit(respond(429, { "x-ratelimit-remaining": "0" }))), /rate limit/i);
  });
});

async function createCheckoutWithLocalOrigin(): Promise<{ root: string; origin: string; head: string; cleanup: () => Promise<void> }> {
  const parent = await mkdtemp(`${os.tmpdir()}/metis-update-origin-`);
  const root = `${parent}/work`;
  const origin = `${parent}/origin.git`;
  await mkdir(root, { recursive: true });
  await execFileAsync("git", ["init", "--bare", origin]);
  await execFileAsync("git", ["init"], { cwd: root });
  await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  await execFileAsync("git", ["config", "user.name", "test"], { cwd: root });
  await writeFile(`${root}/README.md`, "origin fallback\n");
  await execFileAsync("git", ["add", "README.md"], { cwd: root });
  await execFileAsync("git", ["commit", "-m", "init"], { cwd: root });
  await execFileAsync("git", ["remote", "add", "origin", origin], { cwd: root });
  await execFileAsync("git", ["push", "origin", "HEAD:refs/heads/master"], { cwd: root });
  const head = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
  return { root, origin, head, cleanup: () => rm(parent, { recursive: true, force: true }) };
}

test("the latest commit lookup falls back to origin/master when the GitHub API is unreachable", async () => {
  const fixture = await createCheckoutWithLocalOrigin();
  try {
    await withGithubEnv(undefined, async () => {
      const viaRejection = await fetchLatestCommit(offline(), fixture.root);
      assert.equal(viaRejection.sha, fixture.head);
      const viaRateLimit = await fetchLatestCommit(respond(429, { "x-ratelimit-remaining": "0" }), fixture.root);
      assert.equal(viaRateLimit.sha, fixture.head);
    });
  } finally {
    await fixture.cleanup();
  }
});

test("the version list falls back to local commits when GitHub cannot be reached at all", async () => {
  const fixture = await createCheckoutWithLocalOrigin();
  const previousDistDir = process.env.NEXT_DIST_DIR;
  const previousGithubSha = process.env.GITHUB_SHA;
  const previousReleaseCommit = process.env.METIS_RELEASE_COMMIT;
  try {
    delete process.env.GITHUB_SHA;
    delete process.env.METIS_RELEASE_COMMIT;
    process.env.NEXT_DIST_DIR = ".next";
    await withGithubEnv(undefined, async () => {
      const listed = await listUpdateVersions(fixture.root, offline());
      assert.equal(listed.commits[0]?.sha, fixture.head);
      assert.deepEqual(listed.releases, []);
    });
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    if (previousGithubSha === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previousGithubSha;
    if (previousReleaseCommit === undefined) delete process.env.METIS_RELEASE_COMMIT;
    else process.env.METIS_RELEASE_COMMIT = previousReleaseCommit;
    await fixture.cleanup();
  }
});

test("the version list reports the concrete GitHub failure when no local history exists", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-nogit-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  try {
    process.env.NEXT_DIST_DIR = ".next";
    await withGithubEnv(undefined, async () => {
      assert.match(await messageOf(listUpdateVersions(root, offline())), /Could not reach GitHub/);
      assert.match(await messageOf(listUpdateVersions(root, respond(429, { "x-ratelimit-remaining": "0" }))), /rate limit/i);
      assert.match(await messageOf(listUpdateVersions(root, respond(503))), /temporarily unavailable/i);
    });
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    await rm(root, { recursive: true, force: true });
  }
});

test("a half-failed version list names the failing half instead of a status pair", async () => {
  const root = await mkdtemp(`${os.tmpdir()}/metis-update-half-`);
  const previousDistDir = process.env.NEXT_DIST_DIR;
  try {
    process.env.NEXT_DIST_DIR = ".next";
    await withGithubEnv(undefined, async () => {
      const releasesOkCommitsLimited: Fetcher = (async (url: unknown) =>
        String(url).includes("/releases")
          ? new Response("[]", { status: 200 })
          : new Response("{}", { status: 429, headers: { "x-ratelimit-remaining": "0" } })) as Fetcher;
      const message = await messageOf(listUpdateVersions(root, releasesOkCommitsLimited));
      assert.match(message, /rate limit/i);
      assert.match(message, /listing commits/i);
    });
  } finally {
    if (previousDistDir === undefined) delete process.env.NEXT_DIST_DIR;
    else process.env.NEXT_DIST_DIR = previousDistDir;
    await rm(root, { recursive: true, force: true });
  }
});
