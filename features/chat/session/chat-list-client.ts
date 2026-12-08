import { type ChatListPage } from "@/features/chat/session/chat-list-pagination";
import type { ChatIndexEntry } from "@/server/db/store";

export type ChatListState = ChatListPage & { childCursors: Record<string, string | null>; loaded: boolean; loading: boolean; loadingMore: boolean; error: string };
const emptyState = (): ChatListState => ({ childCursors: {}, chats: [], nextCursor: null, projectActivity: {}, loaded: false, loading: false, loadingMore: false, error: "" });

/** One serialized request stream per sidebar scope; obsolete responses never commit. */
export class ChatListClient {
  private state = emptyState();
  private listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private request: Promise<void> | null = null;
  private refreshPending = false;
  private projectId: string | null = null;
  private enabled = false;
  private pages = 1;
  private activeId: string | null = null;
  private childPages = new Map<string, number>();
  constructor(private fetcher: typeof fetch = (input, init) => fetch(input, init)) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<ChatListState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  configure(enabled: boolean, projectId: string | null, activeId: string | null = null) {
    const sameScope=this.enabled && enabled && this.projectId===projectId;
    if (!sameScope) {
      this.pages = 1;
      this.childPages.clear();
    }
    this.activeId = activeId;
    this.controller?.abort();
    this.request = null;
    this.refreshPending = false;
    this.enabled = enabled;
    this.projectId = projectId;
    this.state = sameScope ? {...this.state,chats:this.state.chats.filter(c=>!c.parentChatId&&!c.isSubchat),childCursors:{},error:""} : emptyState();
    this.listeners.forEach(listener => listener());
    if (enabled) void this.refresh();
  }
  dispose() {
    this.enabled = false;
    this.controller?.abort();
    this.controller = null;
    this.request = null;
    this.refreshPending = false;
  }
  setChats = (value: ChatIndexEntry[] | ((current: ChatIndexEntry[]) => ChatIndexEntry[])) => {
    this.publish({ chats: typeof value === "function" ? value(this.state.chats) : value });
  };
  refresh = (): Promise<void> => {
    if (!this.enabled) return Promise.resolve();
    if (this.request) {
      this.refreshPending = true;
      return this.request;
    }
    return this.run(false);
  };
  loadMore = (): Promise<void> => {
    if (!this.enabled || this.request || !this.state.nextCursor) return this.request || Promise.resolve();
    return this.run(true);
  };
  loadChildren = (parent: string): Promise<void> => {
    if (!this.enabled || this.request || !this.state.childCursors[parent]) return this.request || Promise.resolve();
    return this.run(true, parent);
  };
  private run(append: boolean, parent?: string): Promise<void> {
    const controller = new AbortController();
    this.controller = controller;
    this.publish({ loading: true, loadingMore: append && !parent, error: "" });
    const projectId = this.projectId;
    const task = async () => {
      try {
        let cursor = append ? (parent ? this.state.childCursors[parent] : this.state.nextCursor) : null;
        const childCursors = append ? { ...this.state.childCursors } : {} as Record<string, string | null>;
        const active = this.activeId;
        const get = async (extra: Record<string,string>) => {
          const params = new URLSearchParams({ sidebar: "true", ...extra });
          if (projectId) params.set("projectId", projectId);
          const response = await this.fetcher("/api/chats?" + params, { cache: "no-store", signal: controller.signal });
          if (!response.ok) throw new Error("Failed to load chats");
          return response.json();
        };
        const entries = append ? [...this.state.chats] : [];
        const count = append ? 1 : this.pages;
        let fetched = 0;
        let projectActivity = append ? this.state.projectActivity : undefined;
        for (let index = 0; index < count; index++) {
          const page = await get({ limit: parent ? "5" : "20", ...(parent && { parentChatId: parent }), ...(cursor && { cursor }) }) as ChatListPage;
          if (controller.signal.aborted) return;
          entries.push(...page.chats);
          if (!append && index === 0) projectActivity = page.projectActivity ?? {};
          fetched++;
          cursor = page.nextCursor;
          if (!cursor) break;
        }
        if (controller.signal.aborted) return;
        if (parent) {
          this.childPages.set(parent, (this.childPages.get(parent) ?? 1) + 1);
          childCursors[parent] = cursor;
        } else if (!append && active) {
          const { ancestry } = await get({ activeChatId: active }) as { ancestry: ChatIndexEntry[] };
          if (controller.signal.aborted) return;
          const open = new Set(ancestry.map(node => node.id));
          for (const id of this.childPages.keys()) if (!open.has(id)) this.childPages.delete(id);
          const branches = await Promise.all(ancestry.map(async (node, depth) => {
            const rows: ChatIndexEntry[] = [];
            let next: string | null = null;
            for (let i = 0; i < (this.childPages.get(node.id) ?? 1); i++) {
              // Reserve a slot for a deep-linked child without skipping a sibling.
              let page: ChatListPage = await get({ parentChatId: node.id, limit:"5", ...(next && { cursor: next }) });
              const selected = ancestry[depth + 1]?.id;
              if (i===0 && selected && page.chats.length===5 && !page.chats.some(row=>row.id===selected) && !controller.signal.aborted) {
                page = await get({parentChatId:node.id,limit:"4"});
              }
              if (controller.signal.aborted) break;
              rows.push(...page.chats);
              next = page.nextCursor;
              if (!next) break;
            }
            return { id: node.id, rows, next };
          }));
          if (controller.signal.aborted) return;
          for (const branch of branches) {
            entries.push(...branch.rows);
            childCursors[branch.id] = branch.next;
          }
          entries.push(...ancestry);
        }
        if (!parent) this.pages = append ? this.pages + 1 : fetched;
        const chats = [...new Map(entries.map(chat => [chat.id, chat])).values()];
        // Hydrated out-of-page rows belong in the same order as regular pages.
        const desc = (a: string, b: string) => a < b ? 1 : a > b ? -1 : 0;
        if (active) chats.sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned)
          || desc(a.lastMessageSent ?? a.createdAt, b.lastMessageSent ?? b.createdAt) || desc(a.id,b.id));
        this.publish({ chats, childCursors, nextCursor: parent ? this.state.nextCursor : cursor, projectActivity, loaded: true });
      } catch (error) {
        if (!controller.signal.aborted) this.publish({ loaded: true, error: error instanceof Error ? error.message : "Failed to load chats" });
      } finally {
        if (this.controller === controller && !controller.signal.aborted) {
          this.request = null;
          this.publish({ loading: false, loadingMore: false });
          if (this.refreshPending) {
            this.refreshPending = false;
            void this.refresh();
          }
        }
      }
    };
    this.request = Promise.resolve().then(task);
    return this.request;
  }
}
