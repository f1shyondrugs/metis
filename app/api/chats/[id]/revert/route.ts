import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { requestJobCancel } from "@/server/db/db-jobs";
import { getAgentCwd } from "@/server/runtime/mcp";
import { revertMessages } from "@/server/chats/revert";
import { getChat, saveChat } from "@/server/db/db-store";
import { revertChatTitle } from "@/server/chats/chat-title-revert";
import { retainDraftAttachmentPreviews } from "@/server/chats/chat-attachment-preview-store";
import { transaction } from "@/server/db/sqlite";
import { revertChatNotes } from "@/server/agents/shared-context";
import { hydrateToolsForRevert } from "@/server/chats/tool-persistence";
import { withoutProviderSessionBindings } from "@/server/providers/session-bindings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const ownerId = await getAuthenticatedUserId(req) ?? undefined;
  let body: { messageId?: string; keepMessage?: boolean };
  try {
    body = (await req.json()) as { messageId?: string; keepMessage?: boolean };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body.messageId !== "string" || !body.messageId) {
    return Response.json({ error: "messageId is required" }, { status: 400 });
  }

  const rollback = transaction(() => {
    const chat = getChat(id, ownerId);
    if (!chat) return { error: "Not found" } as const;
    const index = chat.messages.findIndex((message) => message.id === body.messageId);
    if (index < 0) return { error: "Message not found" } as const;

    // Invalid requests must not cancel a running job. Serialize valid ones
    // with lease-guarded title updates before projecting the rewound chat.
    requestJobCancel(id, ownerId);

    const target = chat.messages[index];
    const rollbackStart = body.keepMessage === true ? index + 1 : index;
    const discarded = chat.messages.slice(rollbackStart);
    const messagesForRevert = discarded.map((message) => ({
      ...message,
      tools: hydrateToolsForRevert(id, message.id, message.tools),
    }));
    const agentCwd = getAgentCwd(ownerId);
    const revertedNotes = revertChatNotes(id, ownerId, target.createdAt);
    revertChatTitle(chat, index, body.keepMessage === true);
    chat.messages = chat.messages.slice(0, rollbackStart);

    // A native provider must bootstrap from the trimmed durable transcript,
    // not resume a cursor or interactive state from the discarded branch.
    delete chat.agentId;
    chat.sessionState = withoutProviderSessionBindings(chat.sessionState);
    delete chat.queuedMessages;
    delete chat.queueMessage;
    delete chat.pendingQuestion;
    delete chat.pendingApproval;

    const canvasUpdated = discarded.some(message =>
      message.role === "assistant" && message.content.includes("```canvas"));
    if (canvasUpdated) {
      delete chat.canvas;
      if (chat.workspaces) {
        chat.workspaces = chat.workspaces.filter((workspace) => workspace.type !== "canvas");
      }
    }
    chat.runStatus = "cancelled";
    chat.runUpdatedAt = new Date().toISOString();
    const saved = saveChat(chat);
    if (ownerId && target.role === "user" && body.keepMessage !== true) {
      retainDraftAttachmentPreviews(id, ownerId, target.attachments);
    }
    return { saved, revertedNotes, canvasUpdated, messagesForRevert, agentCwd };
  });
  if ("error" in rollback) return Response.json({ error: rollback.error }, { status: 404 });

  const { saved, revertedNotes, canvasUpdated, messagesForRevert, agentCwd } = rollback;
  // Filesystem effects cannot roll back with SQLite or safely replay on its
  // retry path. Only attempt them once the durable rewind has committed.
  const result = revertMessages(messagesForRevert, agentCwd);

  return Response.json({
    chat: saved,
    revertedFiles: result.revertedFiles,
    revertedNotes,
    conflicts: result.revertedFiles.filter((file) => file.status === "conflict"),
    nonReversible: {
      count: result.nonReversibleNames.length,
      names: result.nonReversibleNames,
      tools: result.nonReversibleTools,
    },
    warnings: [
      ...result.revertedFiles
        .filter((file) => file.status === "warning")
        .map((file) => `${file.path}: ${file.reason}`),
      ...(canvasUpdated
        ? ["Canvas content was cleared because its previous state is not stored."]
        : []),
    ],
  });
}
