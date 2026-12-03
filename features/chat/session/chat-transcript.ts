import { z } from "zod";
import { projectClaudeSessionTranscript } from "@/shared/contracts/claude-session-transcript";
import { projectCursorCliTranscript } from "@/shared/contracts/cursor-cli-transcript";
import { CODEX_JSONL_MAX_BYTES, convertCodexChatText, PORTABLE_CHAT_TRANSCRIPT_FORMAT } from "../../../shared/contracts/codex-chat-transcript.mjs";

export const MAX_TRANSCRIPT_JSON_BYTES = 4 * 1024 * 1024;
const bytes = (value: string) => new TextEncoder().encode(value).byteLength;
const text = z.string().min(1).max(32 * 1024).refine(value => {
  try { return value.trim().length > 0 && bytes(value) <= 32 * 1024 && Boolean(encodeURIComponent(value)); }
  catch { return false; }
});
export const chatTranscriptSchema = z.object({
  format: z.literal(PORTABLE_CHAT_TRANSCRIPT_FORMAT),
  title: z.string().trim().min(1).max(120).refine(value => !/[\x00-\x1f\x7f]/u.test(value)),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), text }).strict()).min(1).max(500),
}).strict().refine(value => value.messages.reduce((sum, entry) => sum + bytes(entry.text), 0) <= 512 * 1024);
export type PortableChatTranscript = z.infer<typeof chatTranscriptSchema>;

function localTranscriptKind(name: string) {
  const normalized = name.toLowerCase();
  return normalized.endsWith(".jsonl") ? "codex" : normalized.endsWith(".json") ? "json" : null;
}

export function localChatTranscriptMaxBytes(name: string): number | null {
  const kind = localTranscriptKind(name);
  return kind === "codex" ? CODEX_JSONL_MAX_BYTES : kind === "json" ? MAX_TRANSCRIPT_JSON_BYTES : null;
}

/** Raw rollouts stay in the local preview; only this validated text document is submittable. */
export function parseLocalChatTranscript(fileName: string, source: string): PortableChatTranscript | null {
  const kind = localTranscriptKind(fileName);
  const maxBytes = localChatTranscriptMaxBytes(fileName);
  if (!kind || !maxBytes || source.length > maxBytes) return null;
  try {
    if (kind === "json" && bytes(source) > maxBytes) return null;
    let input: unknown;
    if (kind === "codex") {
      try { input = convertCodexChatText(source); }
      catch {
        const cursor = projectCursorCliTranscript(source);
        if (!cursor) return null;
        input = { format: PORTABLE_CHAT_TRANSCRIPT_FORMAT, ...cursor };
      }
    } else input = JSON.parse(source.replace(/^\uFEFF/u, ""));
    const claude = Array.isArray(input) ? projectClaudeSessionTranscript(input) : null;
    const result = chatTranscriptSchema.safeParse(claude ? { format: PORTABLE_CHAT_TRANSCRIPT_FORMAT, ...claude } : input);
    return result.success ? result.data : null;
  } catch { return null; }
}

/** The at-rest form cannot produce link, image, fenced-block or HTML syntax in legacy renderers. */
export const IMPORTED_CHAT_TEXT_ENCODING = "uri-component-v1" as const;
export const encodeImportedChatText = (value: string) => encodeURIComponent(value).replace(/[!'()*._~-]/gu, char => "%" + char.charCodeAt(0).toString(16).padStart(2, "0"));
export function decodeImportedChatText(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}
