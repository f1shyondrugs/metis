const MAX_BYTES = 4 * 1024 * 1024;
const MAX_RECORDS = 10_000;
const sessionUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Cursor Agent CLI --print --output-format stream-json (without partial output). */
export function projectCursorCliTranscript(source: string) {
  if (new TextEncoder().encode(source).byteLength > MAX_BYTES) return null;
  const lines = source.replace(/^\uFEFF/u, "").trimEnd().split(/\r?\n/u);
  if (lines.length < 4 || lines.length > MAX_RECORDS) return null;
  const messages: Array<{ role: "user" | "assistant"; text: string }> = [];
  let session: string | undefined;
  for (const [index, line] of lines.entries()) {
    const event: unknown = JSON.parse(line);
    if (!object(event) || typeof event.session_id !== "string" ||
        !sessionUuid.test(event.session_id) || (session && event.session_id !== session)) return null;
    session = event.session_id;
    if (index === 0) {
      if (event.type !== "system" || event.subtype !== "init") return null;
      continue;
    }
    if (index === lines.length - 1) {
      if (event.type !== "result" || event.subtype !== "success" || event.is_error !== false ||
          typeof event.result !== "string") return null;
      // The terminal aggregate duplicates the assistant segments. Never import it.
      continue;
    }
    if (event.type === "tool_call" && (event.subtype === "started" || event.subtype === "completed")) continue;
    const role = event.type;
    if ((role !== "user" && role !== "assistant") || role !== (messages.length ? "assistant" : "user")) return null;
    if (role === "assistant" && ("timestamp_ms" in event || "model_call_id" in event)) return null;
    if (!object(event.message) || event.message.role !== role || !Array.isArray(event.message.content)) return null;
    const text: string[] = [];
    for (const block of event.message.content) {
      if (!object(block) || typeof block.type !== "string") return null;
      if (block.type !== "text") continue;
      if (typeof block.text !== "string") return null;
      if (block.text.trim()) text.push(block.text);
    }
    if (!text.length || messages.length >= 500) return null;
    messages.push({ role, text: text.join("\n\n") });
  }
  return messages.length >= 2 ? { title: "Cursor CLI transcript", messages } : null;
}
