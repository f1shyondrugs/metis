import fs from "node:fs/promises";
import { AUDIT_PATH } from "./runtime-config.mjs";

export async function audit(tool, args, outcome = "called") {
  try {
    const clean = tool==="mcp_request_credentials"?{server:args.server,fields:args.fields}:JSON.parse(JSON.stringify(args || {}));
    for(const name of ["env","headers","configuration","values"]) if(clean[name]) clean[name]="[redacted]";
    if (clean.content) clean.content = `[redacted ${String(clean.content).length} chars]`;
    if (tool === "list_memories" && clean.query) clean.query = "[redacted]";
    if (clean.token) clean.token = "[redacted]";
    await fs.appendFile(AUDIT_PATH, JSON.stringify({ at: new Date().toISOString(), tool, outcome, args: clean }) + "\n", "utf8");
  } catch {}
}

export function asText(data) {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }] };
}
