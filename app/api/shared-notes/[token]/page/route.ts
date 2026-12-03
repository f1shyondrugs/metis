import { getAuthenticatedUserId } from "@/server/auth/auth";
import { getGlobalModelSettings } from "@/server/db/db-store";
import { featureFlags } from "@/server/settings/feature-flags";
import { noteMarkdownDownload } from "@/server/notebooks/note-markdown-download";
import { cloneSharedNotePage, getSharedNoteMarkdown, noteShareCredential } from "@/server/notebooks/note-sharing";
import { NoteValidationError } from "@/server/agents/shared-context";
import { requestOriginAllowed } from "@/server/auth/request-network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ token: string }> };
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive" };
const json = (data: unknown, status: number) => Response.json(data, { headers, status });
const unavailable = (access: "not_found" | "password_required") => access === "password_required"
  ? json({ error: "Password required.", passwordRequired: true }, 401)
  : json({ error: "This shared page is unavailable or has been revoked." }, 404);
function selectedNote(req: Request) {
  return new URL(req.url).searchParams.get("noteId") ?? undefined;
}
function validNoteId(id?: string) {
  return id === undefined || (id.length > 0 && id.length <= 200 && !/[\u0000-\u001f\u007f/\\]/.test(id));
}

/** Download Markdown only. The same live share credential is required on every request. */
export async function GET(req: Request, { params }: Context) {
  const { token } = await params;
  const noteId = selectedNote(req);
  if (!validNoteId(noteId)) return json({ error: "Invalid note id." }, 400);
  const page = getSharedNoteMarkdown(token, noteShareCredential(req, token), noteId);
  return page.access === "ok" ? noteMarkdownDownload(page, headers) : unavailable(page.access);
}

/** A copy always lands in the signed-in account's private No Project notebook. */
export async function POST(req: Request, { params }: Context) {
  if (!requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site") return json({ error: "Invalid origin." }, 403);
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return json({ error: "Sign in to clone this page.", signInRequired: true }, 401);
  if (!featureFlags(getGlobalModelSettings(ownerId)).notes) return json({ error: "Notes are disabled." }, 404);
  const { token } = await params;
  const noteId = selectedNote(req);
  if (!validNoteId(noteId)) return json({ error: "Invalid note id." }, 400);
  const idempotencyKey = req.headers.get("idempotency-key") ?? undefined;
  if (idempotencyKey !== undefined && !/^[a-z0-9_-]{1,128}$/i.test(idempotencyKey)) return json({ error: "Invalid idempotency key." }, 400);
  try {
    const copy = await cloneSharedNotePage({ token, ownerId, noteId, idempotencyKey, credential: noteShareCredential(req, token) });
    return copy.access === "ok" ? json({ noteId: copy.noteId }, 201) : unavailable(copy.access);
  } catch (error) {
    if (error instanceof NoteValidationError) return json({ error: error.message }, error.status);
    return json({ error: "Could not clone this shared page." }, 500);
  }
}
