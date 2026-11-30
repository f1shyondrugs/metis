const encoder = new TextEncoder();

export const CODEX_JSONL_MAX_BYTES = 16 * 1024 * 1024;
const MAX_LINES = 100_000;
const MAX_MESSAGES = 500;
const MAX_MESSAGE_BYTES = 32 * 1024;
const MAX_TEXT_BYTES = 512 * 1024;
export const PORTABLE_CHAT_TRANSCRIPT_FORMAT = "metis-chat-text-v1";

export class CodexTranscriptError extends Error {
  constructor(message) {
    super(message);
    this.name = "CodexTranscriptError";
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseRecord(line, lineNumber) {
  let value;
  try { value = JSON.parse(line); } catch {
    throw new CodexTranscriptError("Invalid JSON on line " + lineNumber + ".");
  }
  if (!isRecord(value) || typeof value.type !== "string") {
    throw new CodexTranscriptError("Invalid rollout record on line " + lineNumber + ".");
  }
  return value;
}

/**
 * Convert one text rollout using the type/payload JSONL envelope.
 * Only explicitly supported message events become transcript records.
 * This neither uploads content nor treats transcript strings as instructions.
 */
export function convertCodexChatText(source, title = "Codex transcript") {
  if (typeof source !== "string" || source.length > CODEX_JSONL_MAX_BYTES || encoder.encode(source).byteLength > CODEX_JSONL_MAX_BYTES) {
    throw new CodexTranscriptError("The selected rollout exceeds the 16 MiB source limit.");
  }
  if (typeof title !== "string" || !title.trim() || title.trim().length > 120 || /[\u0000-\u001f\u007f]/u.test(title)) {
    throw new CodexTranscriptError("Use a title of 1–120 characters on a single line.");
  }
  const lines = source.replace(/^\uFEFF/u, "").split(/\r?\n/u);
  if (lines.length > MAX_LINES) throw new CodexTranscriptError("The selected rollout contains too many lines.");

  let sawHeader = false;
  let textBytes = 0;
  const messages = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const record = parseRecord(line, i + 1);
    if (!sawHeader) {
      if (record.type !== "session_meta" || !isRecord(record.payload)) {
        throw new CodexTranscriptError("Select a Codex rollout with a session_meta header.");
      }
      sawHeader = true;
      continue;
    }
    if (record.type === "session_meta") {
      throw new CodexTranscriptError("Select one session, not a concatenation of rollouts.");
    }
    if (record.type !== "event_msg") continue;
    const payload = record.payload;
    if (!isRecord(payload) || typeof payload.type !== "string") {
      throw new CodexTranscriptError("Invalid rollout event on line " + (i + 1) + ".");
    }
    const role = payload.type === "user_message" ? "user" : payload.type === "agent_message" ? "assistant" : null;
    if (!role) continue;
    if (typeof payload.message !== "string") {
      throw new CodexTranscriptError("Invalid message text on line " + (i + 1) + ".");
    }
    const text = payload.message.replace(/\r\n?/gu, "\n");
    if (!text.trim()) continue; // An image-only message has no supported text.
    const bytes = encoder.encode(text).byteLength;
    textBytes += bytes;
    if (messages.length >= MAX_MESSAGES || bytes > MAX_MESSAGE_BYTES || textBytes > MAX_TEXT_BYTES) {
      throw new CodexTranscriptError("The transcript exceeds the text limits; no partial result was produced.");
    }
    messages.push({ role, text });
  }
  if (!sawHeader) throw new CodexTranscriptError("No Codex session header was found.");
  if (!messages.length) throw new CodexTranscriptError("No supported text message events were found.");
  return { format: PORTABLE_CHAT_TRANSCRIPT_FORMAT, title: title.trim(), messages };
}
