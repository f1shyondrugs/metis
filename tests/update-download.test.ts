import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { downloadArchive, UpdateDownloadError } from "../server/updates/github-releases";

async function withDir(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "metis-download-"));
  try { await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
const exists = (file: string) => stat(file).then(() => true, () => false);

test("downloadArchive streams the response to disk", async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, "a.tgz");
    const bytes = Buffer.from("package-bytes");
    const fetcher = (async () => new Response(bytes, { headers: { "content-length": String(bytes.length) } })) as unknown as typeof fetch;
    assert.equal(await downloadArchive(fetcher, "https://example.test/a", file, "Release bundle download"), bytes.length);
    assert.deepEqual(await readFile(file), bytes);
  });
});

test("downloadArchive aborts a stalled stream, removes the partial file and reports UPDATE_DOWNLOAD_INCOMPLETE", async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, "a.tgz");
    const fetcher = (async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(8)); } }))) as unknown as typeof fetch;
    await assert.rejects(
      downloadArchive(fetcher, "https://example.test/a", file, "Release bundle download", { idleTimeoutMs: 80 }),
      (error: unknown) => error instanceof UpdateDownloadError
        && error.code === "UPDATE_DOWNLOAD_INCOMPLETE"
        && /stalled: no data received for \d+ s \(8 bytes received\)/.test(error.message)
        && /check your network and retry/.test(error.message),
    );
    assert.equal(await exists(file), false);
  });
});

test("downloadArchive times out when the server never starts sending", async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, "a.tgz");
    const fetcher = ((_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    })) as unknown as typeof fetch;
    await assert.rejects(
      downloadArchive(fetcher, "https://example.test/a", file, "Master commit download", { connectTimeoutMs: 60 }),
      (error: unknown) => (error as { code?: string }).code === "UPDATE_DOWNLOAD_INCOMPLETE" && /did not start sending/.test((error as Error).message),
    );
    assert.equal(await exists(file), false);
  });
});

test("downloadArchive keeps a slow but steady stream alive and rejects a short one", async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, "a.tgz");
    const bytes = Buffer.from("steady-package");
    const slow = (async () => new Response(new ReadableStream({
      async start(c) { for (const b of bytes) { await new Promise((r) => setTimeout(r, 15)); c.enqueue(Uint8Array.of(b)); } c.close(); },
    }))) as unknown as typeof fetch;
    await downloadArchive(slow, "https://example.test/a", file, "Release bundle download", { idleTimeoutMs: 250 });
    assert.deepEqual(await readFile(file), bytes);

    const short = (async () => new Response(bytes)) as unknown as typeof fetch;
    await assert.rejects(
      downloadArchive(short, "https://example.test/a", file, "Release bundle download", { expectedSize: bytes.length + 5 }),
      (error: unknown) => (error as { code?: string }).code === "UPDATE_DOWNLOAD_INCOMPLETE" && /incomplete \(14 of 19 bytes\)/.test((error as Error).message),
    );
    assert.equal(await exists(file), false);
  });
});

test("downloadArchive reports HTTP errors without a code and leaves no file", async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, "a.tgz");
    const fetcher = (async () => new Response("no", { status: 503 })) as unknown as typeof fetch;
    await assert.rejects(downloadArchive(fetcher, "https://example.test/a", file, "Release bundle download"), /Release bundle download failed \(503\)/);
    assert.equal(await exists(file), false);
  });
});
