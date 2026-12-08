import { randomBytes, randomUUID } from "node:crypto";
import { zip, type Zippable } from "fflate";
import { importNoteArchive, MAX_NOTE_ARCHIVE_BYTES } from "@/server/notebooks/note-archive";
import { isImageMime, MAX_ATTACHMENTS, sanitizeFileName } from "@/server/chats/uploads";
import { parseImageFraming, withImageFraming } from "@/shared/attachments/image-framing";
import { parseSharePreview, type SharePreview } from "@/shared/sharing/share-preview-metadata";
import { signShareCredential, verifyShareCredential } from "@/server/auth/share-credential";
import { hashSharePassword, verifySharePassword } from "@/server/auth/share-password";
import { archiveMarkdownUrls } from "@/server/notebooks/note-archive-content";
import { cardBanner, cardIcon, type CardBanner } from "./note-card-raster";
import { resolveNoteFile } from "@/server/notebooks/note-attachments";
import { completedUploadPath, getCompletedUpload } from "@/server/workspaces/file-upload-store";
import { fileResponse } from "@/server/workspaces/file-response";
import { effectiveFileMime } from "@/shared/attachments/file-types";
import { officePreviewResponse } from "@/server/workspaces/office-preview";
import { config } from "@/server/runtime/config";
import { noteDescendantIds, noteDisplayTitle } from "@/shared/references/notes-tree";
import {boundedPreviewText,documentPreviewSummary} from "@/server/workspaces/document-preview";
import type { NoteShareLink, PublicNoteShare, PublicSharedAsset, PublicSharedNote } from "@/server/notebooks/note-share-types";
import { getIdempotentResponse, getNote, listNotes, normalizeNoteTodos, NoteValidationError } from "@/server/agents/shared-context";
import { getDatabase, transaction } from "@/server/db/sqlite";
import type { SharedNote } from "@/server/db/store";

type ShareRow = {
  note_id: string;
  token: string;
  creator_id: string;
  root_project_id: string | null;
  root_owner_id: string | null;
  created_at: string;
  active: number;
  password_hash: string | null;
  access_key: string | null;
  preview_json: string | null;
};

export class NoteShareUnavailableError extends Error {
  constructor() {
    super("Note not found or not shareable.");
    this.name = "NoteShareUnavailableError";
  }
}

function readablePage(noteId: string, userId: string, allowArchived = false): SharedNote | null {
  // Never pass an absent identity to the internal, intentionally unscoped note helpers.
  if (!userId) return null;
  const note = getNote(noteId, userId);
  return note && note.kind !== "learned_fact" && (allowArchived || !note.archived) ? note : null;
}

function manageablePage(noteId: string, userId: string, allowArchived = false) {
  const note = readablePage(noteId, userId, allowArchived);
  if (!note) throw new NoteShareUnavailableError();
  return note;
}

function shareRow(noteId: string): ShareRow | undefined {
  return getDatabase().prepare("SELECT * FROM note_shares WHERE note_id=?").get(noteId) as ShareRow | undefined;
}

function sharedRoot(share: ShareRow): SharedNote | null {
  const root = readablePage(share.note_id, share.creator_id);
  if (!root || (root.projectId ?? null) !== share.root_project_id || (root.ownerId ?? null) !== share.root_owner_id) return null;
  return root;
}

function storedPreview(value: string | null): SharePreview | undefined {
  if (!value) return undefined;
  try {
    const preview = parseSharePreview(JSON.parse(value));
    return preview && Object.keys(preview).length ? preview : undefined;
  } catch { return undefined; }
}

function link(share: ShareRow): NoteShareLink {
  const preview = storedPreview(share.preview_json);
  return {
    active: Boolean(share.active),
    passwordProtected: Boolean(share.password_hash),
    token: share.token,
    url: "/share/notes/" + share.token,
    createdAt: share.created_at,
    ...(preview ? { preview } : {}),
  };
}

export function getNoteShare(noteId: string, userId: string): NoteShareLink | null {
  manageablePage(noteId, userId);
  const share = shareRow(noteId);
  return share && sharedRoot(share) ? link(share) : null;
}

/** A repeated create reuses the current grant; rotation permanently replaces its bearer token. */
export function createNoteShare(noteId: string, userId: string, rotate = false): NoteShareLink {
  return transaction(() => {
    const root = manageablePage(noteId, userId);
    const current = shareRow(noteId);
    if (!rotate && current && sharedRoot(current)) {
      if (!current.active) {
        current.active = 1;
        current.access_key = randomBytes(32).toString("hex");
        getDatabase().prepare("UPDATE note_shares SET active=1,access_key=? WHERE note_id=?").run(current.access_key, noteId);
      }
      return link(current);
    }
    const share: ShareRow = {
      note_id: root.id,
      token: randomBytes(32).toString("base64url"),
      creator_id: userId,
      root_project_id: root.projectId ?? null,
      root_owner_id: root.ownerId ?? null,
      created_at: new Date().toISOString(),
      active: 1,
      password_hash: current?.password_hash ?? null,
      access_key: randomBytes(32).toString("hex"),
      preview_json: current?.preview_json ?? null,
    };
    getDatabase().prepare(`INSERT INTO note_shares(note_id,token,creator_id,root_project_id,root_owner_id,created_at,active,password_hash,access_key,preview_json)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(note_id) DO UPDATE SET
      token=excluded.token,creator_id=excluded.creator_id,root_project_id=excluded.root_project_id,
      root_owner_id=excluded.root_owner_id,created_at=excluded.created_at,active=excluded.active,
      password_hash=excluded.password_hash,access_key=excluded.access_key,preview_json=excluded.preview_json`)
      .run(share.note_id, share.token, share.creator_id, share.root_project_id, share.root_owner_id, share.created_at,
        share.active, share.password_hash, share.access_key, share.preview_json);
    return link(share);
  });
}

export function updateNoteShare(noteId: string, userId: string, patch: { active?: boolean; password?: string | null; preview?: SharePreview | null }): NoteShareLink {
  return transaction(() => {
    manageablePage(noteId, userId);
    const current = shareRow(noteId);
    if (!current || !sharedRoot(current)) throw new NoteShareUnavailableError();
    const passwordHash = patch.password === undefined ? current.password_hash :
      patch.password?.trim() ? hashSharePassword(patch.password.trim()) : null;
    const active = patch.active === undefined ? current.active : Number(patch.active);
    const key = patch.password !== undefined || active !== current.active ? randomBytes(32).toString("hex") : current.access_key;
    const preview = patch.preview == null ? patch.preview : parseSharePreview(patch.preview);
    if (patch.preview && !preview) throw new NoteValidationError("Invalid social preview settings.");
    const previewJson = preview === undefined ? current.preview_json : preview && Object.keys(preview).length ? JSON.stringify(preview) : null;
    getDatabase().prepare("UPDATE note_shares SET active=?,password_hash=?,access_key=?,preview_json=? WHERE note_id=?")
      .run(active, passwordHash, key, previewJson, noteId);
    return link({ ...current, active, password_hash: passwordHash, access_key: key, preview_json: previewJson });
  });
}

export function revokeNoteShare(noteId: string, userId: string): void {
  transaction(() => {
    manageablePage(noteId, userId, true);
    getDatabase().prepare("DELETE FROM note_shares WHERE note_id=?").run(noteId);
  });
}

function publicPage(note: SharedNote, rootId: string): PublicSharedNote {
  // Use an explicit allowlist: future private note fields must never become public by default.
  const todos = normalizeNoteTodos(note.todos).map(({ id, content, status }) => ({ id, content, status }));
  return {
    id: note.id,
    title: note.title,
    content: note.content,
    ...(todos.length ? { todos } : {}),
    ...(note.kind && note.kind !== "learned_fact" ? { kind: note.kind } : {}),
    parentId: note.id === rootId ? null : note.parentId ?? null,
    sortKey: note.sortKey ?? 0,
    icon: note.icon ?? null,
    fullWidth: Boolean(note.fullWidth),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}

type SharedScope = { share: ShareRow; root: SharedNote; notes: SharedNote[] };

/** Read the grant and its live tree in one transaction so moves/revocations cannot mix scopes. */
function sharedScope(token: string): SharedScope | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return transaction(() => {
    const share = getDatabase().prepare("SELECT * FROM note_shares WHERE token=?").get(token) as ShareRow | undefined;
    if (!share || !share.active) return null;
    const root = sharedRoot(share);
    if (!root) return null;
    const candidates = listNotes({ ownerId: share.creator_id, projectId: share.root_project_id })
      .filter(note => note.kind !== "learned_fact" && !note.archived &&
        (share.root_project_id !== null || (note.ownerId ?? null) === share.root_owner_id));
    // Filtering before traversal also excludes descendants behind an archived, inaccessible,
    // cross-container or learned-fact parent instead of promoting them into this public tree.
    if (!candidates.some(note => note.id === root.id)) return null;
    const ids = noteDescendantIds(candidates, root.id);
    return { share, root, notes: candidates.filter(note => ids.has(note.id)) };
  });
}

// This consumer needs only the canonical grant root, never the descendant tree or a viewer credential.
function publicCardRoot(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return transaction(() => {
    const share = getDatabase().prepare("SELECT * FROM note_shares WHERE token=? AND active=1 AND password_hash IS NULL").get(token) as ShareRow | undefined;
    return share ? sharedRoot(share) : null;
  });
}

export async function getPublicNoteShareAppearance(token: string) {
  const root = publicCardRoot(token);
  if (!root) return null;
  const stillPublic = () => {
    const now = publicCardRoot(token);
    return now && now.id === root.id && now.ownerId === root.ownerId &&
      now.projectId === root.projectId && now.cover === root.cover && now.icon === root.icon && now.title === root.title;
  };
  let banner: CardBanner | null = null;
  const cover = root.cover || "";
  if (/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(cover)) {
    banner = {kind:"color",color:cover};
  } else if (root.ownerId && cover.length <= 2048) {
    const {source, framing, valid} = parseImageFraming(cover);
    // Restrict both the note lookup and the upload namespace to the grant root.
    const ref = valid ? projectAssetSource(source, root, root.ownerId, id => id === root.id ? root : undefined) : null;
    if (ref) {
      const asset = await resolveSharedAsset(ref);
      if (!stillPublic()) return null;
      if (asset) banner = await cardBanner(asset.file, asset.meta.mimeType, framing);
    }
  }
  const icon = await cardIcon(root.icon);
  if (!stillPublic()) return null;
  return {title: boundedPreviewText(noteDisplayTitle(root.title),120) || "Shared notes",icon,banner};
}

/** Metadata stays synchronous and never resolves images. */
export function getPublicNoteShareCard(token: string) {
  const root = publicCardRoot(token);
  return root ? { title: boundedPreviewText(noteDisplayTitle(root.title), 120) || "Shared notes" } : null;
}

export function noteShareCookieName(token: string) {
  return "metis_note_share_" + token;
}
export function noteShareCredential(req: Request, token: string): string | undefined {
  return req.headers.get("cookie")?.split(";").map(part => part.trim())
    .find(part => part.startsWith(noteShareCookieName(token) + "="))?.split("=").slice(1).join("=");
}
function canView(share: ShareRow, credential?: string) {
  if (!share.password_hash) return true;
  return verifyShareCredential(share.token, share.access_key || "", credential);
}
export function getSharedNoteAccess(token: string, credential?: string): "not_found" | "password_required" | "ok" {
  const scope = sharedScope(token);
  return !scope ? "not_found" : canView(scope.share, credential) ? "ok" : "password_required";
}
/** Bounded metadata from the very same live grant/tree as the public reader; never resolve assets. */
export function getSharedNotePreview(token:string,credential?:string,noteId?:string){
 const scope=sharedScope(token);if(!scope||!canView(scope.share,credential))return null;
 const note=scope.notes.find(note=>note.id===(noteId||scope.root.id));if(!note)return null;
 return {title:boundedPreviewText(noteDisplayTitle(note.title),200)||"Shared notebook",description:documentPreviewSummary(note.content).description,icon:note.icon||null};
}

/** A signed, expiring viewer grant tied to this link and current access configuration. */
export function unlockSharedNote(token: string, password: string): string | null {
  const scope = sharedScope(token);
  if (!scope || (scope.share.password_hash && !verifySharePassword(password, scope.share.password_hash))) return null;
  if (!scope.share.access_key) return null;
  return signShareCredential(scope.share.token, scope.share.access_key);
}

type AssetSource =
  | { kind: "note"; noteId: string; attachmentId: string; ownerId: string }
  | { kind: "upload"; uploadId: string; ownerId: string; meta: PublicSharedAsset };

function localAssetPath(source: string): string | null {
  try {
    const url = new URL(source, config.publicUrl);
    // Only local, known storage endpoints are resolved; never fetch or proxy a URL.
    if (url.origin !== new URL(config.publicUrl).origin || url.username || url.password) return null;
    return url.pathname;
  } catch { return null; }
}

function uploadSource(note: SharedNote, uploadId: string, creatorId: string): AssetSource | null {
  // The only candidate namespaces are the readable note creator and the grant creator.
  // Never search accounts for an upload ID.
  for (const ownerId of new Set([note.ownerId, creatorId].filter((id): id is string => Boolean(id)))) {
    try {
      const file = getCompletedUpload(ownerId, uploadId);
      return { kind: "upload", uploadId, ownerId, meta: { url: "", name: file.name, mimeType: file.mimeType, size: file.size } };
    } catch { /* A referenced upload may no longer exist or may belong to a different account. */ }
  }
  return null;
}

function projectAssetSource(original: string, note: SharedNote, creatorId: string,
  findPage: (id: string) => SharedNote | undefined): AssetSource | null {
  const path = localAssetPath(original);
  if (!path) return null;
  const attachment = /^\/api\/notes\/([^/]+)\/attachments\/([a-f0-9-]{36})$/.exec(path);
  if (attachment) {
    let id: string;
    try { id = decodeURIComponent(attachment[1]); } catch { return null; }
    const target = findPage(id);
    return target?.ownerId ? {kind:"note", noteId:target.id, attachmentId:attachment[2], ownerId:target.ownerId} : null;
  }
  const upload = /^\/api\/file-uploads\/([a-f0-9-]{36})\/file$/.exec(path);
  return upload ? uploadSource(note, upload[1], creatorId) : null;
}

function assetSources(scope: SharedScope): Map<string, AssetSource> {
  const sources = new Map<string, AssetSource>();
  const byId = new Map(scope.notes.map(note => [note.id, note]));
  for (const note of scope.notes) {
    const urls = archiveMarkdownUrls(note.content);
    if (note.cover) urls.add(note.cover);
    if (note.asset) urls.add("/api/file-uploads/" + note.asset.id + "/file");
    for (const original of urls) {
      if (sources.has(original)) continue;
      const source = projectAssetSource(original, note, scope.share.creator_id, id => byId.get(id));
      if (source) sources.set(original, source);
    }
  }
  return sources;
}

function publicAssetUrl(token: string, original: string) {
  return "/api/shared-notes/" + token + "/assets?url=" + encodeURIComponent(original);
}

/** Resolve only explicitly referenced files, covers and note-owned assets from the live subtree. */
export function getSharedNote(token: string, credential?: string): PublicNoteShare | null {
  const scope = sharedScope(token);
  if (!scope || !canView(scope.share, credential)) return null;
  const sources = assetSources(scope);
  const assets: Record<string, string> = Object.create(null);
  for (const original of sources.keys()) assets[original] = withImageFraming(publicAssetUrl(token, original), parseImageFraming(original).framing);
  const notes = scope.notes.map(note => {
    const page = publicPage(note, scope.root.id);
    if (note.cover && /^#[0-9a-f]{3,8}$/i.test(note.cover)) page.cover = note.cover;
    else if (note.cover && assets[note.cover]) page.cover = assets[note.cover];
    if (note.asset) {
      const original = "/api/file-uploads/" + note.asset.id + "/file";
      const source = sources.get(original);
      if (source?.kind === "upload") page.asset = { ...source.meta, url: assets[original] };
    }
    return page;
  });
  // React Server Components require plain objects at the client boundary.
  return { rootId: scope.root.id, notes, assets: { ...assets } };
}

async function resolveSharedAsset(source: AssetSource): Promise<{ file: string; meta: { name: string; mimeType: string } } | null> {
  if (source.kind === "note") {
    const resolved = await resolveNoteFile(source.noteId, source.attachmentId, source.ownerId);
    if (!resolved || typeof resolved.meta?.name !== "string" || typeof resolved.meta?.mimeType !== "string") return null;
    return { file: resolved.path, meta: { name: resolved.meta.name, mimeType: resolved.meta.mimeType } };
  }
  try { return { file: completedUploadPath(source.ownerId, source.uploadId), meta: source.meta }; }
  catch { return null; }
}

function sharedPage(token: string, credential?: string, noteId?: string) {
  const scope = sharedScope(token);
  if (!scope) return { access: "not_found" as const };
  if (!canView(scope.share, credential)) return { access: "password_required" as const };
  const note = scope.notes.find(page => page.id === (noteId ?? scope.root.id));
  return note ? { access: "ok" as const, scope, note } : { access: "not_found" as const };
}

export function getSharedNoteMarkdown(token: string, credential?: string, noteId?: string) {
  const selection = sharedPage(token, credential, noteId);
  if (selection.access !== "ok") return selection;
  return { access: "ok" as const, title: selection.note.title, content: selection.note.content };
}

/** Copy only the selected page and its explicitly published assets into the caller's private root. */
export async function cloneSharedNotePage(input: { token: string; credential?: string; noteId?: string; ownerId: string; idempotencyKey?: string }) {
  const { token, credential, noteId, ownerId, idempotencyKey } = input;
  if (!ownerId) throw new NoteValidationError("Sign in to clone this page.", 401);
  const selection = sharedPage(token, credential, noteId);
  if (selection.access !== "ok") return selection;
  const { note, scope } = selection;
  const idempotencyScope = "note:shared-clone:" + token + ":" + note.id;
  // Recheck the current grant above, but replay a committed copy without rereading its source files.
  const previous = idempotencyKey ? getIdempotentResponse<{ rootIds: string[] }>(idempotencyScope, idempotencyKey, ownerId) : null;
  if (previous) return { access: "ok" as const, noteId: previous.rootIds[0] };
  const sources = assetSources(scope);
  const urls = archiveMarkdownUrls(note.content);
  if (note.cover) urls.add(note.cover);
  const ownAsset = note.asset ? "/api/file-uploads/" + note.asset.id + "/file" : undefined;
  if (ownAsset) urls.add(ownAsset);
  const references = [...urls].flatMap(url => {
    const source = sources.get(url);
    return source ? [{ url, source }] : [];
  });
  if (references.length > MAX_ATTACHMENTS) throw new NoteValidationError("This page has too many attachments to clone.", 413);

  const files: Zippable = Object.create(null);
  const attachments: Array<{ id: string; path: string; name: string; mimeType: string; kind: "file" | "image"; sourceUrl: string }> = [];
  const byUrl = new Map<string, (typeof attachments)[number]>();
  let content = note.content;
  let remaining = MAX_NOTE_ARCHIVE_BYTES - 512 * 1024 - Buffer.byteLength(content);
  for (const { url, source } of references) {
    const base = parseImageFraming(url).source;
    const existing = byUrl.get(base);
    if (existing) continue;
    const asset = await resolveSharedAsset(source);
    if (!asset) throw new NoteValidationError("A shared attachment is no longer available.", 409);
    const response = fileResponse(asset.file, asset.meta);
    const byteLength = Number(response.headers.get("content-length"));
    if (!response.ok || !Number.isSafeInteger(byteLength) || byteLength <= 0) {
      await response.body?.cancel();
      throw new NoteValidationError("A shared attachment is no longer available.", 409);
    }
    if (byteLength > remaining) {
      await response.body?.cancel();
      throw new NoteValidationError("This page exceeds the attachment limit for cloning.", 413);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== byteLength) throw new NoteValidationError("A shared attachment changed while cloning.", 409);
    remaining -= bytes.byteLength;
    const id = randomUUID();
    const name = sanitizeFileName(asset.meta.name);
    const mimeType = asset.meta.mimeType.slice(0, 200);
    const attachment = { id, path: "files/" + id + "/" + name, name, mimeType,
      kind: isImageMime(mimeType) ? "image" as const : "file" as const, sourceUrl: base };
    attachments.push(attachment);
    byUrl.set(base, attachment);
    files[attachment.path] = bytes;
  }
  if (ownAsset && !content.includes(ownAsset)) {
    const attachment = byUrl.get(ownAsset);
    if (attachment) {
      const label = attachment.name.replace(/[\[\]\\]/g, "\\$&");
      content += (content ? "\n\n" : "") + (attachment.kind === "image" ? "!" : "") + "[" + label + "](" + ownAsset + ")";
    }
  }
  const cover = note.cover && (/^#[0-9a-f]{3,8}$/i.test(note.cover) || byUrl.has(parseImageFraming(note.cover).source)) ? note.cover : undefined;
  files["page.md"] = new TextEncoder().encode(content);
  files[".metis/pages.json"] = new TextEncoder().encode(JSON.stringify({ format: "metis-pages", formatVersion: 1, pages: [{
    id: note.id, parentId: null, path: "page.md", title: note.title.slice(0, 200).replace(/[\uD800-\uDBFF]$/, ""), icon: note.icon, cover,
    fullWidth: note.fullWidth, todos: publicPage(note, scope.root.id).todos, attachments,
  }] }));
  const bytes = await new Promise<Uint8Array>((resolve, reject) => zip(files, { level: 0 }, (error, archive) => error ? reject(error) : resolve(archive)));
  const assertSourceCurrent = () => {
    const current = sharedPage(token, credential, note.id);
    if (current.access !== "ok" || scope.share.access_key !== current.scope.share.access_key) {
      throw new NoteValidationError("This share link is no longer available.", 404);
    }
    const activeSources = references.length ? assetSources(current.scope) : undefined;
    if (note.version !== current.note.version || references.some(({ url, source }) => JSON.stringify(activeSources?.get(url)) !== JSON.stringify(source))) {
      throw new NoteValidationError("The shared page changed. Try cloning it again.", 409);
    }
  };
  assertSourceCurrent();
  const result = await importNoteArchive({
    ownerId, projectId: null, parentId: null,
    idempotencyKey, idempotencyScope,
    file: new File([new Uint8Array(bytes)], "clone.zip"), assertSourceCurrent,
  });
  return { access: "ok" as const, noteId: result.rootIds[0] };
}

/** Every file request repeats grant, current membership, subtree and exact-reference checks. */
export async function getSharedNoteAsset(token: string, original: string, req: Request): Promise<Response | null> {
  const scope = sharedScope(token);
  const credential = noteShareCredential(req, token);
  if (!scope || !canView(scope.share, credential)) return null;
  const source = assetSources(scope).get(original);
  if (!source) return null;
  const asset = await resolveSharedAsset(source);
  if (!asset) return null;
  const { file, meta } = asset;
  // File metadata resolution can await I/O. Recheck after it so a revoked grant or moved
  // page cannot complete an authorization check against an earlier subtree.
  const current = sharedScope(token);
  if (!current || !canView(current.share, credential) || JSON.stringify(assetSources(current).get(original)) !== JSON.stringify(source)) return null;
  try {
    return new URL(req.url).searchParams.get("preview") === "1"
      ? officePreviewResponse(file, effectiveFileMime(meta.mimeType, meta.name))
      : fileResponse(file, meta, req);
  } catch { return null; }
}
