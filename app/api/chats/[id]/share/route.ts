import { getAuthenticatedUserId } from "@/server/auth/auth";
import { deleteChatShare, getChatMetadata, updateChatShare } from "@/server/db/db-store";
import { projectRole } from "@/server/projects/project-access";
import type { ChatShare } from "@/server/db/store";
import { parseSharePreview } from "@/shared/sharing/share-preview-metadata";
import { chatShareNoteSettings, defaultChatShareNotes, MAX_CHAT_SHARE_NOTES, type ChatShareNoteSetting } from "@/server/chats/chat-share-note-artifacts";
import { DEFAULT_CHAT_SHARE_CONTENT } from "@/server/chats/chat-share-defaults";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store, max-age=0" };

const noteChange = z.object({
  shareId: z.string().min(1).max(128), id: z.string().trim().min(1).max(128), publish: z.boolean(),
  expectedRevision: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict().refine(value => !value.publish || value.expectedRevision !== undefined);

const initialNotesSchema = z.array(z.object({
  id: z.string().min(1).max(128), revision: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()).max(MAX_CHAT_SHARE_NOTES);

function publicShare(share: ChatShare, noteArtifacts?: ChatShareNoteSetting[]) {
  return {
    id: share.id,
    active: share.active,
    passwordProtected: Boolean(share.passwordHash),
    content: share.content,
    preview: share.preview,
    noteArtifacts,
    createdAt: share.createdAt,
    updatedAt: share.updatedAt,
  };
}

/** Opening sharing settings must not create or reactivate a public link. */
export async function GET(req: Request, { params }: Params) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const { id } = await params;
  const chat = getChatMetadata(id, userId);
  if (!chat || (chat.projectId && projectRole(chat.projectId, userId) !== "owner")) {
    return Response.json({ error: "Not found" }, { status: 404, headers });
  }
  return Response.json(chat.share ? { share: publicShare(chat.share, chatShareNoteSettings(chat, userId)) }
    : { share: null, draft: { content: DEFAULT_CHAT_SHARE_CONTENT, notes: defaultChatShareNotes(chat, userId) } }, { headers });
}

export async function PATCH(req: Request, { params }: Params) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });

  let body: { active?: boolean; password?: string | null; content?: ChatShare["content"]; preview?: unknown; noteArtifact?: unknown; initialNotes?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid sharing settings" }, { status: 400, headers });
  }
  if (body.active !== undefined && typeof body.active !== "boolean") {
    return Response.json({ error: "active must be a boolean" }, { status: 400, headers });
  }
  if (body.password !== undefined && body.password !== null && typeof body.password !== "string") {
    return Response.json({ error: "password must be a string or null" }, { status: 400, headers });
  }

  const { preview: rawPreview, noteArtifact: rawNoteChange, initialNotes: rawInitialNotes, ...patch } = body;
  const initialNotes = rawInitialNotes === undefined ? undefined : initialNotesSchema.safeParse(rawInitialNotes);
  if (initialNotes && (!initialNotes.success || patch.active !== true || rawNoteChange !== undefined)) {
    return Response.json({ error: "Invalid initial note selection" }, { status: 400, headers });
  }
  const noteArtifact = rawNoteChange === undefined ? undefined : noteChange.safeParse(rawNoteChange);
  if (noteArtifact && !noteArtifact.success) {
    return Response.json({ error: "Invalid note selection" }, { status: 400, headers });
  }
  const preview = rawPreview == null ? rawPreview : parseSharePreview(rawPreview);
  if (rawPreview != null && !preview) {
    return Response.json({ error: "Enter a valid social preview. Images must use a public HTTPS URL." }, { status: 400, headers });
  }
  const { id } = await params;
  const chat = updateChatShare(id, { ...patch, preview, noteArtifact: noteArtifact?.data, initialNotes: initialNotes?.data }, userId);
  if (!chat?.share) return Response.json({
    error: noteArtifact || initialNotes ? "This selection is unavailable. Reopen sharing settings to review the current version." : "Not found",
  }, { status: 404, headers });
  return Response.json({ share: publicShare(chat.share, chatShareNoteSettings(chat, userId)) }, { headers });
}

export async function DELETE(req: Request, { params }: Params) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const { id } = await params;
  const chat = deleteChatShare(id, userId);
  if (!chat) return Response.json({ error: "Not found" }, { status: 404, headers });
  return Response.json({ ok: true }, { headers });
}
