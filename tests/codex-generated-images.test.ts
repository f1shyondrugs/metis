import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-codex-images-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root,
  AI_CHAT_ROOT: root, AI_CHAT_SECRETS_KEY: "ef".repeat(32),
});
test.after(() => rmSync(root, { recursive: true, force: true }));

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9xkAAAAASUVORK5CYII=", "base64");
const DAY = 24 * 60 * 60 * 1000;

function home() {
  const dir = mkdtempSync(path.join(root, "codex-home-"));
  mkdirSync(path.join(dir, "generated_images"), { recursive: true });
  return dir;
}
function image(dir: string, relative: string, ageMs = 0, bytes: Buffer = PNG) {
  const file = path.join(dir, "generated_images", relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  const when = new Date(Date.now() - ageMs);
  utimesSync(file, when, when);
  return file;
}

async function fixture() {
  const { getDatabase } = await import("../server/db/sqlite");
  const { createChat, appendMessage } = await import("../server/db/db-store");
  const { enqueueJob, claimNextJob, appendRunEvent } = await import("../server/db/db-jobs");
  const owner = randomUUID();
  const db = getDatabase();
  db.prepare("INSERT INTO users(id, username, password_hash, created_at) VALUES (?, ?, ?, ?)").run(owner, owner, "unused", new Date().toISOString());
  db.prepare("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(createHash("sha256").update(randomUUID()).digest("hex"), owner, "2099-01-01T00:00:00.000Z");
  const chat = createChat("Images", undefined, owner);
  const job = enqueueJob({ chatId: chat.id, userId: owner, message: "Draw a cat" });
  const claimed = claimNextJob({ workerId: randomUUID() })!;
  assert.equal(claimed.id, job.id);
  const messageId = randomUUID();
  appendMessage(chat.id, { id: messageId, role: "assistant", content: "" }, owner);
  appendRunEvent(job.id, chat.id, owner, "assistantId", { messageId });
  return { db, owner, chat, job, messageId };
}

test("only this turn's regular image files count, scoped to the thread folder when there is one", async () => {
  const { findCodexGeneratedImages } = await import("../server/providers/codex/generated-images");
  const dir = home();
  const outside = path.join(root, "secret.png");
  writeFileSync(outside, PNG);
  image(dir, "thread-1/fresh.png");
  image(dir, "thread-1/nested/deep.webp", 1000);
  image(dir, "thread-1/old.png", 3 * DAY);
  image(dir, "thread-1/empty.png", 0, Buffer.alloc(0));
  image(dir, "thread-2/other.png");
  writeFileSync(path.join(dir, "generated_images", "thread-1", "notes.txt"), "not an image");
  symlinkSync(outside, path.join(dir, "generated_images", "thread-1", "link.png"));
  const since = Date.now() - 60_000;
  const names = (found: { images: Array<{ file: string }> }) => new Set(found.images.map((item) => path.basename(item.file)));

  const scoped = findCodexGeneratedImages(dir, since, { threadId: "thread-1" });
  assert.deepEqual(names(scoped), new Set(["fresh.png", "deep.webp"]));
  assert.ok(scoped.images.every((item) => item.mimeType.startsWith("image/")));
  assert.equal(scoped.truncated, false);

  assert.deepEqual(names(findCodexGeneratedImages(dir, since)), new Set(["fresh.png", "deep.webp", "other.png"]));
  // Unknown or unsafe thread ids fall back to the time window instead of escaping the images folder.
  assert.equal(findCodexGeneratedImages(dir, since, { threadId: "thread-9" }).images.length, 3);
  assert.equal(findCodexGeneratedImages(dir, since, { threadId: "../.." }).images.length, 3);
  assert.deepEqual(findCodexGeneratedImages(path.join(root, "missing-home"), since), { images: [], truncated: false });
});

test("a turn cannot attach more than eight images", async () => {
  const { findCodexGeneratedImages, CODEX_GENERATED_IMAGE_LIMIT } = await import("../server/providers/codex/generated-images");
  const dir = home();
  for (let index = 0; index < 11; index += 1) image(dir, `t/${index}.png`, index * 10);
  const found = findCodexGeneratedImages(dir, Date.now() - 60_000, { threadId: "t" });
  assert.equal(CODEX_GENERATED_IMAGE_LIMIT, 8);
  assert.equal(found.images.length, 8);
  assert.equal(found.truncated, true);
});

test("old images are pruned from the persistent home without leaving the images folder or following links", async () => {
  const { pruneCodexGeneratedImages } = await import("../server/providers/codex/generated-images");
  const dir = home();
  const keepOutside = path.join(root, "keep-me.png");
  writeFileSync(keepOutside, PNG);
  const old = image(dir, "gone/old.png", 20 * DAY);
  const recent = image(dir, "stay/recent.png", 1 * DAY);
  symlinkSync(keepOutside, path.join(dir, "generated_images", "stay", "link-old.png"));
  symlinkSync(path.dirname(keepOutside), path.join(dir, "generated_images", "linked-dir"));
  const sibling = path.join(dir, "sessions-old.png");
  writeFileSync(sibling, PNG);
  utimesSync(sibling, new Date(Date.now() - 30 * DAY), new Date(Date.now() - 30 * DAY));

  assert.equal(pruneCodexGeneratedImages(dir), 1);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(path.dirname(old)), false, "the emptied folder is removed");
  assert.equal(existsSync(recent), true);
  assert.equal(existsSync(keepOutside), true, "a symlink target outside is never touched");
  assert.equal(existsSync(sibling), true, "files outside generated_images are never touched");
});

test("new images are copied into the chat on the active assistant message and are not attached twice", async () => {
  const { attachCodexGeneratedImages } = await import("../server/providers/codex/generated-images");
  const { getChat } = await import("../server/db/db-store");
  const { chatUploadDir } = await import("../server/chats/uploads");
  const f = await fixture();
  const dir = home();
  const first = image(dir, "thread-a/one.png");
  const startedAt = Date.now() - 5_000;

  const result = await attachCodexGeneratedImages({
    home: dir, sinceMs: startedAt, threadId: "thread-a", chatId: f.chat.id, jobId: f.job.id, ownerId: f.owner,
  });
  assert.equal(result.attached.length, 1);
  assert.equal(result.skipped, 0);
  const saved = getChat(f.chat.id, f.owner)!.messages.find((message) => message.id === f.messageId)!;
  assert.equal(saved.attachments?.length, 1);
  assert.equal(saved.attachments?.[0]?.kind, "image");
  assert.equal(saved.attachments?.[0]?.mimeType, "image/png");
  assert.match(saved.attachments?.[0]?.name ?? "", /^generated-image-1\.png$/);
  const copied = path.join(chatUploadDir(f.chat.id, f.owner), saved.attachments![0]!.storedName);
  assert.deepEqual(readFileSync(copied), PNG);
  assert.equal(existsSync(first), true, "the original stays in the Codex home for follow-up turns");

  // The next turn starts later: the earlier image is not attached again.
  const later = await attachCodexGeneratedImages({
    home: dir, sinceMs: Date.now() + 10_000, threadId: "thread-a", chatId: f.chat.id, jobId: f.job.id, ownerId: f.owner,
  });
  assert.equal(later.attached.length, 0);

  const logged = JSON.stringify(f.db.prepare("SELECT message, context FROM error_logs WHERE message LIKE 'Codex generated%'").all());
  assert.match(logged, /Codex generated images attached to the chat/);
  assert.doesNotMatch(logged, /codex-home-|generated_images|thread-a/, "logs carry counts, never paths");
});

test("a file that cannot be registered is skipped, its copy is removed and the turn is not failed", async () => {
  const { attachCodexGeneratedImages } = await import("../server/providers/codex/generated-images");
  const { chatUploadDir } = await import("../server/chats/uploads");
  const f = await fixture();
  const dir = home();
  image(dir, "thread-b/one.png");
  image(dir, "thread-b/two.png", 10);
  const result = await attachCodexGeneratedImages({
    home: dir, sinceMs: Date.now() - 5_000, threadId: "thread-b", chatId: f.chat.id, jobId: randomUUID(), ownerId: f.owner,
  });
  assert.equal(result.attached.length, 0);
  assert.equal(result.skipped, 2);
  const uploads = chatUploadDir(f.chat.id, f.owner);
  assert.deepEqual(existsSync(uploads) ? readdirSync(uploads) : [], [], "no orphaned copy is left behind");
  assert.match(JSON.stringify(f.db.prepare("SELECT message FROM error_logs").all()), /could not be attached/);
});

test("image generation is on only for ChatGPT-login connections and every other built-in tool stays off", async () => {
  const { codexMcpOnlyConfig } = await import("../server/providers/codex/adapter");
  const off = codexMcpOnlyConfig();
  const on = codexMcpOnlyConfig({ imageGeneration: true });
  assert.equal(off.features.image_generation, false);
  assert.equal(on.features.image_generation, true);
  const others = (features: Record<string, boolean>) => Object.entries(features).filter(([key]) => key !== "image_generation");
  assert.deepEqual(others(on.features), others(off.features));
  assert.ok(others(on.features).every(([, value]) => value === false), "shell, browser, computer use and the rest remain disabled");
  assert.equal(on.web_search, "disabled");
});

test("the switch reaches the Codex command line: on for ChatGPT login, off otherwise", { skip: process.platform === "win32" }, async () => {
  const { Codex } = await import("@openai/codex-sdk");
  const { codexMcpOnlyConfig } = await import("../server/providers/codex/adapter");
  const executable = path.join(root, "fake-codex");
  const capture = path.join(root, "argv.json");
  // Stands in for the CLI: records its arguments and ends the turn without contacting any service.
  writeFileSync(executable, '#!/usr/bin/env node\nconst fs=require("node:fs");fs.writeFileSync(process.env.METIS_ARGV_CAPTURE,JSON.stringify(process.argv.slice(2)));process.stdin.resume();process.stdin.on("end",()=>process.exit(0));\n');
  chmodSync(executable, 0o700);
  for (const imageGeneration of [true, false]) {
    const client = new Codex({
      codexPathOverride: executable,
      config: codexMcpOnlyConfig({ imageGeneration }),
      env: { ...(process.env as Record<string, string>), METIS_ARGV_CAPTURE: capture },
    });
    await client.startThread({ workingDirectory: root, skipGitRepoCheck: true }).run("fixture");
    const args = JSON.parse(readFileSync(capture, "utf8")) as string[];
    assert.ok(args.includes(`features.image_generation=${imageGeneration}`), `image_generation=${imageGeneration} must be passed`);
    assert.ok(args.includes("features.shell_tool=false"), "other built-in tools stay off in both modes");
  }
});
