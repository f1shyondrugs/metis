#!/usr/bin/env node
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { extname } from "node:path";
import { CODEX_JSONL_MAX_BYTES, CodexTranscriptError, convertCodexChatText } from "../shared/contracts/codex-chat-transcript.mjs";

const USAGE = "Usage: node scripts/convert-codex-chat.mjs <rollout.jsonl> [title]\n"
  + "Select one local file. Output is a text-only transcript on stdout; nothing is uploaded.\n"
  + "Review it before sharing: the captured input text itself can contain private information.\n";

async function readSelectedFile(filename) {
  let handle;
  try {
    const selected = await lstat(filename);
    if (!selected.isFile()) throw new CodexTranscriptError("Select a regular file, not a link or directory.");
    handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== selected.ino || stat.dev !== selected.dev) {
      throw new CodexTranscriptError("The selected file changed before it could be read.");
    }
    if (stat.size > CODEX_JSONL_MAX_BYTES) throw new CodexTranscriptError("The selected rollout exceeds the 16 MiB source limit.");
    const parts = [];
    let read = 0;
    // Read at most one byte past the limit even if the file grows during conversion.
    for await (const chunk of handle.createReadStream({ start: 0, end: CODEX_JSONL_MAX_BYTES, autoClose: false })) {
      read += chunk.length;
      if (read > CODEX_JSONL_MAX_BYTES) throw new CodexTranscriptError("The selected rollout exceeds the 16 MiB source limit.");
      parts.push(chunk);
    }
    try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts, read)); }
    catch { throw new CodexTranscriptError("The selected rollout is not valid UTF-8."); }
  } catch (error) {
    if (error instanceof CodexTranscriptError) throw error;
    throw new CodexTranscriptError("Could not read the selected file.");
  } finally {
    await handle?.close();
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  process.stdout.write(USAGE);
} else if (args.length < 1 || args.length > 2 || extname(args[0]).toLowerCase() !== ".jsonl") {
  process.stderr.write(USAGE);
  process.exitCode = 2;
} else {
  try {
    const result = convertCodexChatText(await readSelectedFile(args[0]), args[1]);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } catch (error) {
    const message = error instanceof CodexTranscriptError ? error.message : "The selected transcript could not be converted.";
    process.stderr.write(message + "\n");
    process.exitCode = 1;
  }
}
