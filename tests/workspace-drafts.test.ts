import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceDraftSaver, mergeIncomingWorkspace, type WorkspaceDraftPatch } from "../features/workspace/workspace-drafts";

const server = { id: "plan-1", name: "Plan", content: "saved", version: 3 };

test("server refresh keeps a newer unsaved Markdown draft", () => {
  const local = { ...server, content: "saved plus new text" };
  assert.deepEqual(
    mergeIncomingWorkspace(server, local, { content: local.content }),
    local,
  );
});

test("older server snapshots cannot replace a newer saved workspace", () => {
  const local = { ...server, content: "latest", version: 4 };
  assert.deepEqual(mergeIncomingWorkspace(server, local), local);
});

function fixture() {
  let timer = 0;
  const scheduled = new Map<number, () => void>();
  const calls: {
    chatId: string; base: typeof server; patch: WorkspaceDraftPatch; signal: AbortSignal;
    resolve: (value: { workspace: typeof server; conflict?: boolean }) => void;
  }[] = [];
  const visible: Array<{ chatId: string; version: number }> = [];
  const conflicts: string[] = [];
  const client = createWorkspaceDraftSaver<typeof server>({
    schedule: fn => (scheduled.set(++timer, fn), timer),
    cancel: id => { scheduled.delete(id); },
    save: (chatId, base, patch, signal) =>
      new Promise(resolve => calls.push({ chatId, base, patch, signal, resolve })),
    onWorkspace: (chatId, workspace) => { visible.push({ chatId, version: workspace.version }); },
    onConflict: chatId => conflicts.push(chatId),
    onError: (_id, error) => assert.fail(String(error)),
  });
  const flush = () => {
    for (const [id, fn] of [...scheduled]) { scheduled.delete(id); fn(); }
  };
  return { client, calls, scheduled, visible, conflicts, flush };
}
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

test("an edit made during an in-flight save uses the acknowledged version without losing the newer draft", async () => {
  const f = fixture();
  f.client.edit("A", server, { name: " Local " });
  f.flush();
  f.client.edit("A", server, { content: "newer" });
  f.flush();
  assert.equal(f.calls.length, 1, "at most one PATCH per workspace");
  const renamed = { ...server, name: "Local", version: 4 };
  f.calls[0].resolve({ workspace: renamed });
  await turn();
  assert.deepEqual(f.client.merge("A", renamed), { ...renamed, content: "newer" });
  f.flush();
  assert.deepEqual(f.calls[1].patch, { content: "newer" });
  assert.equal(f.calls[1].base.version, 4);
  f.calls[1].resolve({ workspace: { ...renamed, content: "newer", version: 5 } });
  await turn();
  assert.deepEqual(f.visible.map(x => x.version), [4, 5]);
  assert.equal(f.scheduled.size, 0);
});

test("a conflicting field is kept as a draft, and only unrelated fields are automatically retried", async () => {
  const f = fixture();
  f.client.edit("A", server, { name: "Local title", content: "local text" });
  f.flush();
  const remote = { ...server, content: "concurrent agent text", version: 4 };
  f.calls[0].resolve({ workspace: remote, conflict: true });
  await turn();
  assert.deepEqual(f.conflicts, ["A"]);
  assert.equal(f.client.merge("A", remote).content, "local text");
  assert.equal(f.client.merge("B", remote).content, "concurrent agent text");
  f.flush();
  assert.deepEqual(f.calls[1].patch, { name: "Local title" });
  const saved = { ...remote, name: "Local title", version: 5 };
  f.calls[1].resolve({ workspace: saved });
  await turn();
  f.flush();
  assert.equal(f.calls.length, 2, "did not auto-overwrite the conflicting text");
  f.client.edit("A", f.client.merge("A", saved), { content: "explicit follow-up" });
  f.flush();
  assert.equal(f.calls[2].base.version, 5);
  assert.deepEqual(f.calls[2].patch, { content: "explicit follow-up" });
});

test("discard and account cleanup abort old work and ignore late save results", async () => {
  const f = fixture();
  f.client.edit("A", server, { content: "A" });
  f.flush();
  f.client.edit("B", server, { content: "B" });
  f.client.discard("B", server.id);
  f.client.clear();
  assert.equal(f.calls[0].signal.aborted, true);
  assert.equal(f.scheduled.size, 0);
  f.calls[0].resolve({ workspace: { ...server, version: 4 } });
  await turn();
  assert.deepEqual(f.visible, []);
  assert.equal(f.client.merge("A", server).content, "saved");
});
