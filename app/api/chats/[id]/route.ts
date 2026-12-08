import { trashChatTree } from "@/server/chats/chat-trash";
import { chatModelChain, setChatModelChain } from "@/server/providers/model-chains";
import { CUSTOM_GENERATION_OPTIONS_ID, customGenerationOptionsFromParams } from "@/shared/model-picker/custom-generation-options";
import { modelParamsEqual } from "@/shared/model-picker/model-params";
import { parseModelKey } from "@/shared/model-picker/types";
import { getChatMetadata } from "@/server/db/db-store";
import { ensureChatPage, updateChatOffThread } from "@/server/chats/chat-page-loader";
import { getDatabase } from "@/server/db/sqlite";
import { ownedSubchatParentSql } from "@/server/db/db-subchat-inbox";
import { pageState } from "@/server/chats/chat-page-store";
import { randomUUID, createHash } from "node:crypto";
const pageBootId=randomUUID();
import { canAccessChat } from "@/server/projects/project-access";
import { withChatProgramEvents } from "@/server/chats/chat-program-events-server";
import { archiveProjectAgent, getProjectAgentForChat } from "@/server/projects/project-team";
import { materializeQueuedUploads, type QueuedUploadMessage } from "@/server/chats/queued-uploads";
import { ChatProjectError, validateChatProjectMove } from "@/server/chats/chat-projects";
import { projectModelOverride } from "@/server/projects/project-model-server";
import { getAuthenticatedUser } from "@/server/auth/auth";
import { browserLoginRequest } from "@/server/workspaces/browser-login-client";
import {
  getChatPage,
  type BrowserContext,
  type PendingChatQuestion,
  type WorkspaceItem,
} from "@/server/db/db-store";
import type { ChatSessionState } from "@/server/db/store";
import type { ChatBadge } from "@/server/db/store";
import { requestJobModelSwitch } from "@/server/db/db-jobs";
import { isModelAllowed } from "@/server/providers/model-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const ownerId = user.id;
  const searchParams = new URL(req.url).searchParams;
  if (searchParams.get("parent") === "true") {
    const headers = { "Cache-Control": "private, no-store" };
    if (!canAccessChat(id, ownerId)) return Response.json({ error: "Not found" }, { status: 404, headers });
    const row = getDatabase().prepare(`SELECT p.id, p.title FROM chat_list
      JOIN chat_list p ON p.id = ${ownedSubchatParentSql}
      WHERE chat_list.id = ?`).get(id) as { id: string; title: string } | undefined;
    return Response.json({ parentChat: row && canAccessChat(row.id, ownerId) ? row : null }, { headers });
  }
  const requestedLimit = Number(searchParams.get("messageLimit") || "10");
  const requestedOffset = Number(searchParams.get("messageOffset") || "0");
  const messageLimit = Number.isFinite(requestedLimit)
    ? Math.min(100, Math.max(1, Math.floor(requestedLimit)))
    : 10;
  const messageOffset = Number.isFinite(requestedOffset)
    ? Math.max(0, Math.floor(requestedOffset))
    : 0;
  if (!canAccessChat(id,ownerId)) return Response.json({ error: "Not found" }, { status: 404 });
  try { await ensureChatPage(id); } catch { return Response.json({ error: "History is being prepared. Please retry." }, { status: 503, headers: { "Retry-After": "1" } }); }
  if (!canAccessChat(id, ownerId)) return Response.json({ error:"Not found" },{status:404});
  // Both local writes and commits from other connections invalidate this token,
  // including job/handoff status changes that do not alter chat.updatedAt.
  const db=getDatabase();
  const version=JSON.stringify([db.prepare("PRAGMA data_version").get(),db.prepare("SELECT total_changes() AS changes").get()]);
  // Shared project chats have a different personal model/options projection per account.
  const etag=JSON.stringify(createHash("sha256").update(JSON.stringify([pageBootId, ownerId, id, searchParams.toString(), version])).digest("base64url"));
  if(req.headers.get("if-none-match")===etag)return new Response(null,{status:304,headers:{ETag:etag,"Cache-Control":"private, no-store"}});
  const beforeValue=searchParams.get("messageBefore");
  const before=beforeValue!==null && Number.isSafeInteger(Number(beforeValue)) && Number(beforeValue)>=0 ? Number(beforeValue) : undefined;
  const page = getChatPage(id, ownerId, messageLimit, messageOffset,before);
  if (!page) {
    const state=pageState(db,id);
    if(state && (state.revision!==state.ready_revision || state.revision!==state.context_revision))return Response.json({error:"Chat changed while loading. Retry shortly."},{status:503,headers:{"Retry-After":"1"}});
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  return Response.json({ ...page, chat: { ...page.chat, messages: withChatProgramEvents(page.chat.messages, id, ownerId) } }, { headers: { "Cache-Control": "private, no-store", ETag: etag } });
}

export async function PATCH(req: Request, { params }: Params) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const ownerId = user.id;
  let body: {
    title?: string;
    titleSource?: "default" | "user" | "agent";
    agentTitleLocked?: boolean;
    keywords?: string[] | null;
    agentId?: string | null;
    modelId?: string | null;
    modelParams?: Array<{ id: string; value: string }> | null;
    queuedMessages?: QueuedUploadMessage[] | null;
    pinned?: boolean;
    archived?: boolean;
    canvas?: string | null;
    workspaces?: WorkspaceItem[] | null;
    browserContext?: BrowserContext | null;
    sessionState?: ChatSessionState | null;
    pendingQuestion?: PendingChatQuestion | null;
    runtimeMode?: string | null;
    badge?: ChatBadge | null;
    readRevision?: number;
    touchUpdatedAt?: boolean;
    projectId?: string | null;
  };
  try {
    body = (await req.json()) as {
      title?: string;
      titleSource?: "default" | "user" | "agent";
      agentTitleLocked?: boolean;
      keywords?: string[] | null;
      agentId?: string | null;
      modelId?: string | null;
      modelParams?: Array<{ id: string; value: string }> | null;
      queuedMessages?: QueuedUploadMessage[] | null;
      pinned?: boolean;
      archived?: boolean;
      canvas?: string | null;
      workspaces?: WorkspaceItem[] | null;
      browserContext?: BrowserContext | null;
      sessionState?: ChatSessionState | null;
      pendingQuestion?: PendingChatQuestion | null;
      runtimeMode?: string | null;
      badge?: ChatBadge | null;
    readRevision?: number;
      touchUpdatedAt?: boolean;
      projectId?: string | null;
    };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!canAccessChat(id, ownerId)) return Response.json({ error: "Not found" }, { status: 404 });
  try {
    body.queuedMessages = materializeQueuedUploads(id, body.queuedMessages, ownerId);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not save queued attachments" }, { status: 400 });
  }

  const teamAgent = getProjectAgentForChat(id, ownerId);
  if (body.projectId !== undefined) {
    if (body.projectId !== null && (typeof body.projectId !== "string" || !body.projectId.trim())) {
      return Response.json({ error: "Invalid project ID" }, { status: 400 });
    }
    try { validateChatProjectMove(id, body.projectId, ownerId); }
    catch (error) {
      if (error instanceof ChatProjectError) return Response.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }
  if (body.readRevision !== undefined && (!Number.isSafeInteger(body.readRevision) || body.readRevision < 0)) return Response.json({ error: "Invalid read revision" }, { status: 400 });
  const requestedModelId =
    typeof body.modelId === "string" ? body.modelId.trim() : "";
  if (requestedModelId && !isModelAllowed(ownerId, requestedModelId)) {
    return Response.json(
      { error: "This model is not available for your account" },
      { status: 403 },
    );
  }

  const projectModel = projectModelOverride(teamAgent?.projectId, ownerId);
  if (projectModel) { body.modelId = projectModel.modelId; body.modelParams = projectModel.modelParams; }
  if (requestedModelId || body.modelParams !== undefined) {
    const current = getChatMetadata(id, ownerId);
    if (!current) return Response.json({ error: "Not found" }, { status: 404 });
    const selectingDifferentModel = Boolean(requestedModelId && current.modelId !== requestedModelId);
    if (body.modelParams != null && (!Array.isArray(body.modelParams)
      || body.modelParams.some(param => !param || typeof param.id !== "string" || typeof param.value !== "string"))) {
      return Response.json({ error: "Invalid model options." }, { status: 400 });
    }
    const params = body.modelParams ?? undefined;
    if (!projectModel && !selectingDifferentModel && body.modelParams !== undefined
      && chatModelChain(ownerId, id) && !modelParamsEqual(current.modelParams, params)) {
      return Response.json({ error: "Model options are set in Settings → Models → Model Chains." }, { status: 409 });
    }
    if (params?.some(param => param.id === CUSTOM_GENERATION_OPTIONS_ID)
      && !customGenerationOptionsFromParams(params, parseModelKey(requestedModelId || current.modelId || "").providerKey)) {
      return Response.json({ error: "Invalid custom generation options for this provider." }, { status: 400 });
    }
    if (selectingDifferentModel) setChatModelChain(ownerId, id, null);
  }
  const sessionState = body.sessionState ? { ...body.sessionState } : body.sessionState;
  // Only the internal subagent route may widen a child's goal reference scope.
  if (sessionState) delete sessionState.goalOriginChatId;
  let chat;
  try {
    chat = await updateChatOffThread(
      id,
      ownerId,
      {
        ...body,
        sessionState,
        pendingApproval: undefined,
        approvedPatterns: undefined,
        // PATCH is used for UI/session metadata. Only message writes should
        // move a chat in the activity-sorted sidebar.
        touchUpdatedAt: body.touchUpdatedAt === true,
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === "WorkspaceNameConflict") {
      return Response.json(
        { error: "A plan with this name already exists" },
        { status: 409 },
      );
    }
    throw error;
  }
  if (!chat) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const switchModelId = projectModel?.modelId || requestedModelId || (body.modelParams !== undefined ? chat.modelId : undefined);
  const modelSwitch = switchModelId
    ? requestJobModelSwitch(
        id,
        ownerId,
        switchModelId,
        body.modelParams || undefined,
      )
    : null;
  // Metadata/session PATCHes do not need to send the complete transcript back
  // to the browser. Large chats can contain several megabytes of messages,
  // and returning them here multiplies the cost of otherwise tiny autosaves.
  return Response.json({
    chat: {
      ...chat,
      messages: [],
    },
    ...(modelSwitch?.pendingModelId
      ? {
          modelSwitch: {
            requested: true,
            jobId: modelSwitch.id,
            modelId: modelSwitch.pendingModelId,
          },
        }
      : {}),
  });
}

export async function DELETE(req: Request, { params }: Params) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const ownerId = user.id;
  const teamAgent = getProjectAgentForChat(id, ownerId);
  if (teamAgent) { archiveProjectAgent(teamAgent.projectId, teamAgent.id, ownerId); return Response.json({ ok: true, archived: true }); }
  const deletedIds = trashChatTree(id, ownerId);
  if (!deletedIds) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  for (const key of deletedIds) await browserLoginRequest(ownerId,key,"forget_chat",{},true).catch(()=>{});
  return Response.json({ ok: true, deletedIds });
}
