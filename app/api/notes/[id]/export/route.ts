import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { getNote } from "@/server/agents/shared-context";
import { noteMarkdownDownload } from "@/server/notebooks/note-markdown-download";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const ownerId = await getAuthenticatedUserId(req) ?? undefined;
  const { id } = await params;
  const note = getNote(id, ownerId);
  if (!note || note.kind === "learned_fact") return Response.json({ error: "Note not found" }, { status: 404 });
  return noteMarkdownDownload(note);
}
