import { readShellFixtureSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { mergeQueuedFollowUps } from "../features/chat/composer/composer-send";
import * as queueClient from "../features/chat/queue/queue-client";

// Exercise the shell closures, not a reconstruction of their mappers.
const source = ts.createSourceFile("app-shell.tsx", readShellFixtureSource(),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations: string[] = [];
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === "persistActiveSnapshot" &&
      node.initializer && ts.isCallExpression(node.initializer)) {
    declarations.push("const persistActiveSnapshot = " + node.initializer.arguments[0].getText(source) + ";");
  }
  if (ts.isFunctionDeclaration(node) && ["persistQueuedFollowUps", "applyServerQueuedMessages"].includes(node.name?.text ?? "")) {
    declarations.push(node.getText(source));
  }
  ts.forEachChild(node, visit);
}
visit(source);
const js = ts.transpileModule(declarations.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const references = [
  { kind: "chat", id: "z", label: "Previous discussion", source: "pinned" },
  { kind: "chat", id: "a", label: "Other discussion", source: "explicit" },
];
const attachment = (id: string) => ({ id, name: id + ".png", storedName: id + ".png", kind: "image", mimeType: "image/png", size: 12 });
const attachments = [attachment("second"), attachment("first")];
const uploadIds = ["upload-z", "upload-a"];
const rich = { id: "q-z", text: "Compare", referenceText: "Two chats", references, attachments, uploadIds };
const bare = { id: "q-a", text: "Next" };
function localItems() {
  return [
    { id: rich.id, text: rich.text, referenceText: rich.referenceText, references, storedAttachments: attachments,
      uploadIds, assistantDeviceId: "desktop", files: [{ id: "pending-only",
        file: new File(["local-only"], "draft.png"), previewUrl: "blob:local-only" }] },
    { ...bare, referenceText: "", references: [], storedAttachments: [], uploadIds: [], assistantDeviceId: "", files: [] },
  ];
}

type QueueState = { chatId: string; messages: unknown[] };
function fixture() {
  const chatId = "chat";
  const items = localItems();
  const cache = new Map<string, { queuedMessages: unknown[] }>();
  const requests: unknown[] = [];
  let queue: QueueState = { chatId, messages: [] };
  const handlers = vm.runInNewContext(js + "\n;({persistActiveSnapshot, persistQueuedFollowUps, applyServerQueuedMessages})", {
    ...queueClient, mergeQueuedFollowUps,
    activeChatIdRef: { current: chatId }, activeChatIncognito: false,
    stateRef: { current: { chatId, queueChatId: chatId, messages: [], queuedMessages: items } },
    queuedSendRef: { current: new Set() }, removedIdsFor: () => new Set(),
    chatCacheRef: { current: cache }, CHAT_MESSAGE_PRELOAD_MAX: 100,
    referencesRef: { current: [] }, normalizeComposerDraftReferences: () => [],
    normalizeBrowserContext: () => ({}), composerPersistChatRef: { current: chatId }, inputUpdatedAtRef: { current: "" },
    setQueuedState: (update: (current: QueueState) => QueueState) => { queue = update(queue); },
    fetch: async (url: string, init: RequestInit) => {
      requests.push({ url, method: init.method, items: JSON.parse(String(init.body)).queuedMessages });
      return Response.json({});
    },
  });
  return { chatId, items, cache, requests, handlers, queue: () => queue.messages };
}

test("active snapshot omits assistantDeviceId in both RAM and PATCH, even when set", () => {
  const f = fixture();
  f.handlers.persistActiveSnapshot();
  // Clone across VM realms without JSON: an own key set to undefined must still fail in RAM.
  assert.deepEqual(structuredClone(f.cache.get(f.chatId)?.queuedMessages), [rich, bare]);
  assert.deepEqual(f.requests, [{ url: "/api/chats/chat", method: "PATCH", items: [rich, bare] }]);
});

test("follow-up PATCH keeps a nonempty assistantDeviceId but omits empty optional fields", () => {
  const f = fixture();
  f.handlers.persistQueuedFollowUps(f.chatId, f.items);
  assert.deepEqual(f.requests, [{ url: "/api/chats/chat", method: "PATCH",
    items: [{ ...rich, assistantDeviceId: "desktop" }, bare] }]);
});

test("incoming queue restores stored attachments and device context without pending files", () => {
  const f = fixture();
  const serverItem = { ...rich, assistantDeviceId: "desktop" };
  f.handlers.applyServerQueuedMessages(f.chatId, structuredClone([serverItem, bare]));
  assert.deepEqual(structuredClone(f.queue()), [
    { ...serverItem, files: [], storedAttachments: attachments },
    { ...bare, files: [], storedAttachments: undefined },
  ]);
});
