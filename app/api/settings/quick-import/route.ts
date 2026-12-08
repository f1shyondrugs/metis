import { createHash } from "node:crypto";
import { getAuthenticatedUserId } from "@/server/auth/auth";
import { isHostAdmin } from "@/server/auth/user-access";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { browserLoginSameOrigin } from "@/server/workspaces/browser-login-client";
import { gatewayToolForRequest } from "@/server/runtime/gateway-request";
import { getGlobalModelSettings } from "@/server/db/db-store";
import { listInstalledSkills } from "@/server/skills/skills";
import { addPersonalSkill, validateSkillPackage } from "@/server/skills/personal-skills";
import { quickImportSchema, QUICK_IMPORT_MAX_BYTES, type ImportResult } from "@/shared/contracts/quick-import";

export const runtime = "nodejs";
const response = (value: unknown, status: number) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

async function readBundle(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, json = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > QUICK_IMPORT_MAX_BYTES) { await reader.cancel(); return null; }
      json += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(json + decoder.decode()) as unknown;
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export async function POST(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return response({ error: "Unauthorized" }, 401);
  if (!req.headers.has("origin") || !browserLoginSameOrigin(req)) return response({ error: "Use the same Metis origin." }, 403);
  if (req.headers.get("content-type")?.split(";", 1)[0].trim() !== "application/json") {
    return response({ error: "Expected JSON." }, 415);
  }
  if (!consumeRateLimit("settings-quick-import:" + ownerId, 6, 60_000).allowed) {
    return response({ error: "Wait before importing again." }, 429);
  }
  const parsed = quickImportSchema.safeParse(await readBundle(req));
  if (!parsed.success) return response({ error: "Invalid or oversized import." }, 400);
  const { mcp, skills } = parsed.data;
  if (mcp.length && !isHostAdmin(ownerId)) return response({ error: "Only host administrators can import MCP servers." }, 403);
  try { for (const pack of skills) validateSkillPackage(pack.files); }
  catch { return response({ error: "At least one skill package has invalid paths, files or size." }, 400); }

  const result: ImportResult[] = [];
  if (mcp.length) {
    const current = await gatewayToolForRequest(req, "list_mcp_servers", { include_disabled: true }).catch(() => null);
    if (!Array.isArray(current)) return response({ error: "Could not read the MCP registry. Nothing was imported." }, 503);
    const ids = new Set(current.map(item => item?.id));
    for (const config of mcp) {
      const id = "import-" + createHash("sha256").update(ownerId + "\0" + config.name).digest("hex").slice(0, 40);
      let status: ImportResult["status"] = "exists";
      if (!ids.has(id)) {
        const saved = await gatewayToolForRequest(req, "upsert_mcp_server", {
          ...config, id, enabled: false, create_only: true,
        }).catch(() => null);
        const info = saved as { ok?: boolean; exists?: boolean } | null;
        status = info?.exists ? "exists" : info?.ok ? "saved" : "failed";
      }
      result.push({ kind: "mcp", name: config.name, status });
    }
  }
  const installed = new Set(listInstalledSkills(getGlobalModelSettings(ownerId)).map(item => item.id));
  for (const pack of skills) {
    let status: ImportResult["status"] = "exists";
    if (!installed.has(pack.id)) {
      try { addPersonalSkill(ownerId, pack.id, pack.files); status = "saved"; }
      catch { status = "failed"; }
    }
    result.push({ kind: "skill", name: pack.id, status });
  }
  return response({ result }, 200);
}
