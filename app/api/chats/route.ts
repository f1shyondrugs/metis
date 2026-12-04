import { CHAT_LIST_PAGE_SIZE, CHAT_LIST_MAX_PAGE_SIZE, decodeChatListCursor, encodeChatListCursor } from "@/features/chat/session/chat-list-pagination";
import { getProject } from "@/server/projects/projects";
import { listProjectChatAttention } from "@/server/projects/project-chat-attention";
import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { captureApiError } from "@/server/runtime/error-logs";
import { listOwnedSubchatChildIds } from "@/server/db/db-subchat-inbox";
import {
  createChat,
  listChatsForUser,
  updateChat,
  type BrowserContext,
} from "@/server/db/db-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const params = new URL(req.url).searchParams;
    const limitValue = params.get("limit");
    const limit = limitValue === null ? CHAT_LIST_PAGE_SIZE : Number(limitValue);
    if (!Number.isInteger(limit) || limit < 1 || limit > CHAT_LIST_MAX_PAGE_SIZE) {
      return Response.json({ error: "Invalid chat list limit" }, { status: 400 });
    }
    let after;
    try {
      if (params.has("cursor")) after = decodeChatListCursor(params.get("cursor")!);
    } catch {
      return Response.json({ error: "Invalid chat list cursor" }, { status: 400 });
    }
    const userId = (await getAuthenticatedUserId(req)) ?? undefined;
    const sidebar = params.get("sidebar") === "true";
    const rows = listChatsForUser(userId, {
      includeArchived: params.get("includeArchived") === "true",
      limit: limit + 1,
      after,
      projectId: params.get("projectId") || undefined,
      sidebar,
    });
    const page = rows.slice(0, limit);
    // Keep pagination anchored to the original page. Backfill authorized ancestors
    // so a recently active child is not promoted just because its parent is older.
    const chats = [...page];
    if (sidebar && userId) {
      const known = new Set(chats.map(chat => chat.id));
      let current = page;
      for (let depth = 0; depth < 4; depth++) {
        const ids = [...new Set(current.flatMap(chat => chat.parentChatId && !known.has(chat.parentChatId) ? [chat.parentChatId] : []))];
        if (!ids.length) break;
        ids.forEach(id => known.add(id));
        current = listChatsForUser(userId, {
          chatIds: ids, sidebar: true, projectId: params.get("projectId") || undefined,
          includeArchived: params.get("includeArchived") === "true",
        });
        chats.push(...current);
      }
      const projectId = params.get("projectId") || undefined;
      // A child delegated from a project chat is private by default, not a new
      // project member's chat. Present it under that parent for its owner only.
      current = [...chats];
      for (let depth = 0; depth < 4; depth++) {
        const parentIds = new Set(current.map(chat => chat.id));
        const ids = listOwnedSubchatChildIds(userId, [...parentIds], projectId).filter(id => !known.has(id));
        if (!ids.length) break;
        ids.forEach(id => known.add(id));
        current = listChatsForUser(userId, { chatIds: ids, sidebar: true })
          .filter(chat => chat.parentChatId && parentIds.has(chat.parentChatId));
        chats.push(...current);
      }
    }
    return Response.json({
      chats,
      nextCursor: rows.length > limit ? encodeChatListCursor(page[page.length - 1]) : null,
      ...(sidebar && !after && userId ? { projectActivity: listProjectChatAttention(userId) } : {}),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    captureApiError("/api/chats GET", error, req);
    return Response.json({ error: "Could not list chats" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    let body: {
      title?: string;
      browserContext?: BrowserContext;
      modelId?: string;
      modelParams?: Array<{ id: string; value: string }>;
      incognito?: boolean;
      modeId?: string;
      runtimeMode?: string;
      projectId?: string;
    } = {};
    try {
      body = (await req.json()) as {
        title?: string;
        browserContext?: BrowserContext;
        modelId?: string;
        modelParams?: Array<{ id: string; value: string }>;
        incognito?: boolean;
        modeId?: string;
        runtimeMode?: string;
        projectId?: string;
      };
    } catch {
      body = {};
    }

    const ownerId = (await getAuthenticatedUserId(req)) ?? undefined;
    if (body.projectId && getProject(body.projectId, ownerId)?.mode === "agents") return Response.json({ error: "Create an agent in this project." }, { status: 400 });
    let chat = createChat(
      body.title,
      body.browserContext,
      ownerId,
      {
        id: body.modelId?.trim(),
        params: Array.isArray(body.modelParams) ? body.modelParams : undefined,
      },
      { incognito: body.incognito === true, projectId: body.projectId?.trim() || undefined },
    );
    if (body.modeId?.trim() || body.runtimeMode?.trim()) {
      chat = updateChat(chat.id, {
        ...(body.modeId?.trim() ? { sessionState: { modeId: body.modeId.trim().slice(0, 80) } } : {}),
        ...(body.runtimeMode?.trim() ? { runtimeMode: body.runtimeMode.trim() } : {}),
      }, ownerId) || chat;
    }
    return Response.json({ chat }, { status: 201 });
  } catch (error) {
    captureApiError("/api/chats POST", error, req);
    return Response.json({ error: "Could not create chat" }, { status: 500 });
  }
}
