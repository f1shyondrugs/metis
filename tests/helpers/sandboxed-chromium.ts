import test, { type TestContext } from "node:test";
import { chromium } from "playwright";

/**
 * Real-browser tests launch Chromium exactly like production does: headless with
 * `chromiumSandbox: true`. The production sandbox is never relaxed for tests.
 * Hosts that cannot establish that sandbox (missing browser download, seccomp or
 * no-new-privs shells, container without user namespaces) skip these tests with the
 * concrete launch error instead of failing with an unrelated service error.
 *
 * Set METIS_REQUIRE_BROWSER_TESTS=1 (CI) to turn the skip into a hard failure.
 */
let probe: Promise<string | undefined> | undefined;

export function sandboxedChromiumUnavailable(): Promise<string | undefined> {
  probe ??= (async () => {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
      await browser.close();
      return undefined;
    } catch (error) {
      const detail = String((error as Error)?.message ?? error).split("\n").map(line => line.trim()).filter(Boolean).slice(0, 4).join(" | ").slice(0, 400);
      return `sandboxed Chromium cannot start on this host (${detail})`;
    }
  })();
  return probe;
}

/** Like node:test `test`, but skips (or fails under METIS_REQUIRE_BROWSER_TESTS=1) when sandboxed Chromium cannot launch. */
export function browserTest(name: string, fn: (t: TestContext) => unknown | Promise<unknown>): void {
  test(name, async t => {
    const reason = await sandboxedChromiumUnavailable();
    if (reason) {
      if (process.env.METIS_REQUIRE_BROWSER_TESTS === "1") throw new Error(`METIS_REQUIRE_BROWSER_TESTS=1 but ${reason}`);
      t.skip(reason);
      return;
    }
    await fn(t);
  });
}
