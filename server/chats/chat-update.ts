import { chatModelChain, setChatModelChain } from "@/server/providers/model-chains";
import { CUSTOM_GENERATION_OPTIONS_ID, customGenerationOptionsFromParams } from "@/shared/model-picker/custom-generation-options";
import { modelParamsEqual } from "@/shared/model-picker/model-params";
import { parseModelKey } from "@/shared/model-picker/types";
import { getChatMetadata, type BrowserContext, type PendingChatQuestion, type WorkspaceItem } from "@/server/db/db-store";
import { updateChatOffThread } from "@/server/chats/chat-page-loader";
import { canAccessChat } from "@/server/projects/project-access";
import { getProjectAgentForChat } from "@/server/projects/project-team";
import { materializeQueuedUploads, type QueuedUploadMessage } from "@/server/chats/queued-uploads";
import { ChatProjectError, validateChatProjectMove } from "@/server/chats/chat-projects";
import { projectModelOverride } from "@/server/projects/project-model-server";
import type { ChatSessionState, ChatBadge } from "@/server/db/types";
import { requestJobModelSwitch } from "@/server/db/db-jobs";
import { isModelAllowed } from "@/server/providers/model-access";

export type ChatPatchBody = {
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

export type ChatUpdateResult = { status: number; body: unknown };

const fail = (status: number, error: string): ChatUpdateResult => ({ status, body: { error } });

/** Validates and applies a chat metadata PATCH for an authenticated owner. */
export async function updateChatFromPatch(id: string, ownerId: string, body: ChatPatchBody): Promise<ChatUpdateResult> {
  if (!canAccessChat(id, ownerId)) return fail(404, "Not found");
  try {
    body.queuedMessages = materializeQueuedUploads(id, body.queuedMessages, ownerId);
  } catch (error) {
    return fail(400, error instanceof Error ? error.message : "Could not save queued attachments");
  }

  const teamAgent = getProjectAgentForChat(id, ownerId);
  if (body.projectId !== undefined) {
    if (body.projectId !== null && (typeof body.projectId !== "string" || !body.projectId.trim())) {
      return fail(400, "Invalid project ID");
    }
    try { validateChatProjectMove(id, body.projectId, ownerId); }
    catch (error) {
      if (error instanceof ChatProjectError) return fail(error.status, error.message);
      throw error;
    }
  }
  if (body.readRevision !== undefined && (!Number.isSafeInteger(body.readRevision) || body.readRevision < 0)) return fail(400, "Invalid read revision");
  const requestedModelId =
    typeof body.modelId === "string" ? body.modelId.trim() : "";
  if (requestedModelId && !isModelAllowed(ownerId, requestedModelId)) {
    return fail(403, "This model is not available for your account");
  }

  const projectModel = projectModelOverride(teamAgent?.projectId, ownerId);
  if (projectModel) { body.modelId = projectModel.modelId; body.modelParams = projectModel.modelParams; }
  if (requestedModelId || body.modelParams !== undefined) {
    const current = getChatMetadata(id, ownerId);
    if (!current) return fail(404, "Not found");
    const selectingDifferentModel = Boolean(requestedModelId && current.modelId !== requestedModelId);
    if (body.modelParams != null && (!Array.isArray(body.modelParams)
      || body.modelParams.some(param => !param || typeof param.id !== "string" || typeof param.value !== "string"))) {
      return fail(400, "Invalid model options.");
    }
    const params = body.modelParams ?? undefined;
    if (!projectModel && !selectingDifferentModel && body.modelParams !== undefined
      && chatModelChain(ownerId, id) && !modelParamsEqual(current.modelParams, params)) {
      return fail(409, "Model options are set in Settings → Models → Model Chains.");
    }
    if (params?.some(param => param.id === CUSTOM_GENERATION_OPTIONS_ID)
      && !customGenerationOptionsFromParams(params, parseModelKey(requestedModelId || current.modelId || "").providerKey)) {
      return fail(400, "Invalid custom generation options for this provider.");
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
      return fail(409, "A plan with this name already exists");
    }
    throw error;
  }
  if (!chat) {
    return fail(404, "Not found");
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
  return {
    status: 200,
    body: {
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
    },
  };
}
