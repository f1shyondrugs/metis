export type WorkspaceDraftPatch = { name?: string; content?: string };

export function mergeIncomingWorkspace<T extends { name: string; content: string; version?: number }>(
  server: T,
  local?: T,
  pending?: WorkspaceDraftPatch,
): T {
  if (local && (local.version || 0) > (server.version || 0)) return { ...local, ...pending };
  return { ...server, ...pending };
}

type WorkspaceDraftItem = { id: string; name: string; content: string; version?: number };
const draftFields = ["name", "content"] as const;

export function createWorkspaceDraftSaver<T extends WorkspaceDraftItem>(options: {
  schedule: (callback: () => void) => number;
  cancel: (timer: number) => void;
  save: (chatId: string, base: T, patch: WorkspaceDraftPatch, signal: AbortSignal) =>
    Promise<{ workspace: T; conflict?: boolean }>;
  onWorkspace: (chatId: string, workspace: T) => void;
  onConflict: (chatId: string) => void;
  onError: (chatId: string, error: unknown) => void;
}) {
  type Draft = {
    chatId: string;
    base: T;
    patch: WorkspaceDraftPatch;
    conflicts: Set<(typeof draftFields)[number]>;
    timer?: number;
    request?: AbortController;
  };
  const drafts = new Map<string, Draft>();
  const keyFor = (chatId: string, workspaceId: string) => JSON.stringify([chatId, workspaceId]);

  function schedule(key: string, draft: Draft) {
    if (draft.request) return;
    if (draft.timer !== undefined) options.cancel(draft.timer);
    draft.timer = options.schedule(() => {
      draft.timer = undefined;
      void flush(key, draft);
    });
  }

  async function flush(key: string, draft: Draft) {
    if (drafts.get(key) !== draft || draft.request) return;
    const sent: WorkspaceDraftPatch = {};
    for (const field of draftFields) {
      if (!draft.conflicts.has(field) && draft.patch[field] !== undefined) sent[field] = draft.patch[field];
    }
    if (!Object.keys(sent).length) return;
    const request = new AbortController();
    const base = draft.base;
    draft.request = request;
    let retry = false;
    try {
      const { workspace, conflict } = await options.save(draft.chatId, base, sent, request.signal);
      if (drafts.get(key) !== draft) return;
      draft.base = workspace;
      let newlyConflicted = false;
      for (const field of draftFields) {
        const pending = draft.patch[field];
        if (pending === undefined) continue;
        if (pending === workspace[field] || (!conflict && pending === sent[field])) {
          delete draft.patch[field];
          draft.conflicts.delete(field);
        } else if (conflict && base[field] !== workspace[field]) {
          draft.conflicts.add(field);
          newlyConflicted = true;
        }
      }
      retry = !conflict || (workspace.version ?? 1) > (base.version ?? 1);
      if (!Object.keys(draft.patch).length) drafts.delete(key);
      options.onWorkspace(draft.chatId, workspace);
      if (newlyConflicted) options.onConflict(draft.chatId);
    } catch (error) {
      if (drafts.get(key) === draft) options.onError(draft.chatId, error);
    } finally {
      draft.request = undefined;
      if (retry && drafts.get(key) === draft &&
          draftFields.some(field => draft.patch[field] !== undefined && !draft.conflicts.has(field))) {
        schedule(key, draft);
      }
    }
  }

  function discard(key: string, draft: Draft) {
    drafts.delete(key);
    if (draft.timer !== undefined) options.cancel(draft.timer);
    draft.request?.abort();
  }

  return {
    edit(chatId: string, workspace: T, patch: WorkspaceDraftPatch) {
      const key = keyFor(chatId, workspace.id);
      const draft: Draft = drafts.get(key) ?? { chatId, base: workspace, patch: {}, conflicts: new Set() };
      for (const field of draftFields) {
        if (patch[field] === undefined) continue;
        draft.patch[field] = patch[field];
        draft.conflicts.delete(field);
      }
      drafts.set(key, draft);
      schedule(key, draft);
    },
    merge(chatId: string, server: T, local?: T) {
      const draft = drafts.get(keyFor(chatId, server.id));
      const newest = draft && (draft.base.version ?? 1) > (local?.version ?? 0) ? draft.base : local;
      return mergeIncomingWorkspace(server, newest, draft?.patch);
    },
    discard(chatId: string, workspaceId: string) {
      const key = keyFor(chatId, workspaceId);
      const draft = drafts.get(key);
      if (draft) discard(key, draft);
    },
    clear() {
      for (const [key, draft] of drafts) discard(key, draft);
    },
  };
}
