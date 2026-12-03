import assert from "node:assert/strict";
import test from "node:test";
import { replaceBrowserFrameUrl } from "../features/workspace/browser/browser-frame-url";
import { closeBrowserResources } from "../server/workspaces/browser-resource-cleanup";
import { BoundedChatSnapshotCache, estimateChatSnapshotBytes, writeClientChatSnapshot, clearClientChatSnapshots, deleteClientChatSnapshot } from "../features/chat/session/client-chat-cache";

test("10000 superseded livestream frames keep only one Blob URL without load events", () => {
  const oldCreate = URL.createObjectURL;
  const oldRevoke = URL.revokeObjectURL;
  const live = new Set<string>();
  let serial = 0;
  URL.createObjectURL = () => { const url = `blob:test-${++serial}`; live.add(url); return url; };
  URL.revokeObjectURL = (url) => { live.delete(url); };
  try {
    const image = { src: "", onload: null, onerror: null };
    const blob = new Blob(["frame"]);
    let current: string | null = null;
    for (let index = 0; index < 10000; index++) {
      current = replaceBrowserFrameUrl(current, blob, image);
      assert.equal(live.size, 1);
    }
    assert.equal(replaceBrowserFrameUrl(current, blob, null), null);
    assert.equal(live.size, 0);
    const brokenImage = { set src(_value: string) { throw new Error("detached image"); }, get src() { return ""; }, onload: null, onerror: null };
    assert.throws(() => replaceBrowserFrameUrl(null, blob, brokenImage), /detached image/);
    assert.equal(live.size, 0);
  } finally { URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke; }
});

test("10000 cache inserts stay bounded and protect the active chat", () => {
  const cache = new BoundedChatSnapshotCache<string, { content: string }>(() => ["active"], 8, 4096);
  cache.set("active", { content: "active transcript" });
  for (let index = 0; index < 10000; index++) {
    cache.set(`prefetch-${index}`, { content: "x".repeat(150) });
    assert.ok(cache.size <= 8);
    assert.ok([...cache.values()].reduce((sum, value) => sum + estimateChatSnapshotBytes(value), 0) <= 4096);
    assert.ok(cache.has("active"));
  }
  cache.set("oversized", { content: "x".repeat(4096) });
  assert.equal(cache.has("oversized"), false);
  cache.clear();
  cache.set("fresh", { content: "new" });
  assert.equal(cache.size, 1);
});

test("cache sizing bounds cyclic and unusually wide data without serializing a copy", () => {
  const cyclic: { self?: unknown; content: string } = { content: "text" };
  cyclic.self = cyclic;
  assert.ok(estimateChatSnapshotBytes(cyclic) < 1024);
  assert.ok(estimateChatSnapshotBytes({ content: "x".repeat(2000) }, 1000) > 1000);
  assert.ok(estimateChatSnapshotBytes(Array.from({ length: 100000 }, () => 0)) > 16 * 1024 * 1024);
});

test("hung, throwing and rejected browser closes do not block remaining cleanup", async () => {
  let closed = 0;
  const started = Date.now();
  await closeBrowserResources([
    { close: () => new Promise(() => {}) },
    { close: async () => { throw new Error("dead pipe"); } },
    { close: () => { throw new Error("synchronous dead pipe"); } },
    { close: async () => { closed++; } },
  ], 15);
  assert.equal(closed, 1);
  assert.ok(Date.now() - started < 1000);
});

// Browser lifecycle is tested with real contexts in browser-resource-lifecycle.test.ts.

test("disk cache pruning reads metadata only and preserves other account scopes", async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const rows = Array.from({ length: 12 }, (_, index) => ({ key: `owner::${index}`, scope: "owner", cachedAt: index, value: { messages: ["large transcript"] } }));
  rows.push({ key: "other::secret", scope: "other", cachedAt: 1, value: { messages: ["private"] } });
  const request = (result: unknown) => {
    const req: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  let bulkReads = 0;
  const db = {
    close() {},
    transaction() {
      const tx: { oncomplete?: () => void; objectStore(): unknown } = {
        objectStore: () => ({
          put: (row: typeof rows[number]) => { rows.push(row); queueMicrotask(() => tx.oncomplete?.()); },
          count: () => request(rows.length),
          getAll: () => { bulkReads++; throw new Error("bulk transcript cloning is forbidden"); },
          delete: (key: string) => { const index = rows.findIndex((row) => row.key === key); if (index >= 0) rows.splice(index, 1); },
          openCursor: () => {
            const req: { result: unknown; onsuccess?: () => void } = { result: null };
            let index = 0;
            const advance = () => queueMicrotask(() => {
              const row = rows[index++];
              req.result = row ? { value: row, continue: advance } : null;
              req.onsuccess?.();
            });
            advance();
            return req;
          },
        }),
      };
      return tx;
    },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { indexedDB: { open: () => request(db) } } });
  try {
    await writeClientChatSnapshot("owner", "new", { messages: ["new"] });
    assert.equal(rows.filter((row) => row.scope === "owner").length, 8);
    assert.ok(rows.some((row) => row.key === "other::secret"));
    await clearClientChatSnapshots("owner");
    assert.deepEqual(rows.map((row) => row.key), ["other::secret"]);
    assert.equal(bulkReads, 0);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("an IndexedDB connection arriving after a blocked open is closed", async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let closed = 0;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { indexedDB: { open: () => {
    const req: { result: unknown; onblocked?: () => void; onsuccess?: () => void } = { result: { close: () => { closed++; } } };
    queueMicrotask(() => { req.onblocked?.(); queueMicrotask(() => req.onsuccess?.()); });
    return req;
  } } } });
  try {
    await deleteClientChatSnapshot("owner", "chat");
    await Promise.resolve();
    assert.equal(closed, 1);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
