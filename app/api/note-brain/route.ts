import { getAuthenticatedUserId } from "@/server/auth/auth";
import { browserLoginSameOrigin } from "@/server/workspaces/browser-login-client";
import { changeBrainLink, readBrainDocument, readBrainIndex, updateBrainDocument } from "@/server/notebooks/note-brain";
import { isBrainPageId } from "@/shared/contracts/note-brain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return reply({ error: "Unauthorized" }, 401);
  const id = new URL(req.url).searchParams.get("id");
  if (id === null) return reply(readBrainIndex(ownerId));
  const page = isBrainPageId(id) && readBrainDocument(ownerId, id);
  return page ? reply({ page }) : reply({ error: "Page not found" }, 404);
}

export async function PATCH(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId || !browserLoginSameOrigin(req)) return reply({ error: "Unauthorized" }, 401);
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return reply({ error: "Invalid page update" }, 400);
  const { id, context, revision, markdown, link, target } = body as Record<string, unknown>;
  if (link !== undefined) {
    if ((link !== "add" && link !== "remove") || !isBrainPageId(id) || !isBrainPageId(target) || id === target
      || !(context === null || isBrainPageId(context))) return reply({error:"Invalid page link."},400);
    const status=changeBrainLink(ownerId,id,target,context,link==="add");
    if (status==="missing") return reply({error:"Page not found."},404);
    if (status==="context") return reply({error:"Switch to the source page’s project before linking."},403);
    return reply({status});
  }
  if (!isBrainPageId(id) || !(context === null || isBrainPageId(context)) || typeof revision !== "string"
    || !/^[a-f0-9]{64}$/.test(revision) || typeof markdown !== "string") {
    return reply({ error: "Invalid page update" }, 400);
  }
  const result = updateBrainDocument(ownerId, id, context, revision, markdown);
  switch (result.status) {
    case "saved": return reply({ page: result.page });
    case "invalid": return reply({ error: "Use 1 to 10,000 characters." }, 400);
    case "context": return reply({ error: "Switch to the page’s project before editing." }, 403);
    case "conflict": return reply({ error: "This page changed. Copy your edits before reloading." }, 409);
    case "missing": return reply({ error: "Page not found" }, 404);
  }
}
