import type { ChatPage, ChatSessionState, ChatSnapshot, Msg } from "@/shared/contracts/chat-client";
import { normalizeRuntimeMode } from "@/shared/contracts/runtime-mode";
import { MODEL_STORAGE_KEY } from "@/shared/model-picker/client-model-selection";
import { mapApiMessages } from "@/features/chat/transcript/message-projection";
import { normalizeBrowserContext, workspacesFromChat } from "@/features/workspace/workspace-session";
import { CHAT_MESSAGE_LOAD_LIMIT, fetchReadWithRetry } from "./chat-navigation";
import type { ChatModelSettingsSelection } from "./chat-model-settings";

export function readChatPage(chatId: string, init?: RequestInit): Promise<Response> {
  return fetchReadWithRetry(
    `/api/chats/${chatId}?messageLimit=${CHAT_MESSAGE_LOAD_LIMIT}&messageOffset=0`,
    { cache: "no-store", ...init },
  );
}

export function storedChatPageModelId(page: ChatPage) {
  return page.chat.modelId || localStorage.getItem(MODEL_STORAGE_KEY) || "";
}

type Projection = {
  chatId?: string;
  sessionFallback?: ChatSessionState;
  messageOffset?: number;
  messages?: Msg[];
};

/** A server page is the only source of queue state. Cache hydration chooses what to restore. */
export function projectChatPage(
  { chat, messageOffset, hasEarlierMessages }: ChatPage,
  selection: ChatModelSettingsSelection,
  projection: Projection = {},
): ChatSnapshot {
  return {
    messages: projection.messages ?? mapApiMessages(chat.messages, chat.runStatus),
    chatTitle: chat.title,
    incognito: Boolean(chat.incognito),
    updatedAt: chat.updatedAt,
    activityRevision: chat.activityRevision,
    agentId: chat.agentId,
    ...selection,
    removedQueuedMessageIds: chat.removedQueuedMessageIds,
    queuedMessages: Array.isArray(chat.queuedMessages) ? chat.queuedMessages : [],
    workspaces: workspacesFromChat(chat),
    browserContext: normalizeBrowserContext(chat.browserContext, projection.chatId ?? chat.id),
    sessionState: chat.sessionState || projection.sessionFallback || {},
    runStatus: chat.runStatus,
    queueMessage: chat.queueMessage,
    pendingQuestion: chat.pendingQuestion,
    runtimeMode: normalizeRuntimeMode(chat.runtimeMode),
    pendingApproval: chat.pendingApproval,
    messageOffset: projection.messageOffset ?? messageOffset ?? 0,
    hasEarlierMessages: Boolean(hasEarlierMessages),
  };
}
