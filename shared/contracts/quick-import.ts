import { z } from "zod";

export const QUICK_IMPORT_MAX_BYTES = 3_000_000;
const identifier = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const plain = (max: number) => z.string().trim().min(1).max(max).refine(value => !/[\x00-\x1f\x7f]/u.test(value));
const endpoint = plain(2048).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && !value.includes("\\");
  } catch { return false; }
});
const remote = z.object({ kind: z.literal("remote"), name: plain(96), url: endpoint }).strict();
const stdio = z.object({
  kind: z.literal("stdio"), name: plain(96), command: plain(256),
  args: z.array(plain(512)).max(32),
}).strict();
const skill = z.object({
  id: z.string().regex(identifier),
  files: z.array(z.object({
    path: z.string().min(1).max(250), content: z.string().max(QUICK_IMPORT_MAX_BYTES), encoding: z.enum(["utf8", "base64"]),
  }).strict()).min(1).max(100),
}).strict();
export const quickImportSchema = z.object({
  format: z.literal("metis-quick-import-v1"),
  mcp: z.array(z.discriminatedUnion("kind", [remote, stdio])).max(30),
  skills: z.array(skill).max(10),
}).strict().refine(value => (value.mcp.length + value.skills.length > 0) &&
  new Set(value.mcp.map(item => item.name)).size === value.mcp.length &&
  new Set(value.skills.map(item => item.id)).size === value.skills.length);
export type QuickImport = z.infer<typeof quickImportSchema>;
export type ImportResult = { kind: "mcp" | "skill"; name: string; status: "saved" | "exists" | "failed" };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Project only supported fields. Raw provider config never leaves the browser. */
export function projectMcpConfig(input: unknown) {
  const root = record(input);
  const items = record(root?.mcpServers ?? root?.mcp_servers);
  if (!items) return null;
  const mcp: QuickImport["mcp"] = [];
  let skipped = 0;
  for (const [name, value] of Object.entries(items)) {
    const config = record(value);
    if (!config || mcp.length >= 30) { skipped++; continue; }
    const result = typeof config.url === "string"
      ? remote.safeParse({ name, kind: "remote", url: config.url })
      : stdio.safeParse({ name, kind: "stdio", command: config.command, args: config.args ?? [] });
    if (result.success && !mcp.some(item => item.name === result.data.name)) mcp.push(result.data);
    else skipped++;
  }
  return { mcp, skipped };
}
