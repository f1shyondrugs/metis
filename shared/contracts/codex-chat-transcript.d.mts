export const CODEX_JSONL_MAX_BYTES: number;
export const PORTABLE_CHAT_TRANSCRIPT_FORMAT: "metis-chat-text-v1";
export class CodexTranscriptError extends Error {}
export function convertCodexChatText(source: string, title?: string): {
  format: typeof PORTABLE_CHAT_TRANSCRIPT_FORMAT;
  title: string;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
};
