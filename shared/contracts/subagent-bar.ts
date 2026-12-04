export function normalizeToolName(name: string) {
  return name.replace(/[\s-]+/g, "_").toLowerCase();
}

/** Status/wait/cancel tools are not delegation, even when they carry an agentId. */
export function isSubagentControlName(name: string) {
  const value = normalizeToolName(name);
  return (
    /(^|_)(subagent|delegate)_(status|cancel|wait)(_|$)/.test(value) ||
    /subagent(status|cancel)|delegatestatus/.test(value) ||
    value.includes("subagent_status") ||
    value.includes("subagent_cancel") ||
    value.includes("subagent_wait")
  );
}

export function isSubchatSendName(name: string) {
  return /(?:^|__)subchat_send$/.test(normalizeToolName(name));
}

/** Real spawn/delegate tools that should appear in the chat bar. */
export function isSubagentSpawnName(name: string) {
  const value = normalizeToolName(name);
  if (isSubagentControlName(value)) return false;
  return (
    value === "task" ||
    value === "delegate_subagent" ||
    value.includes("delegate_subagent") ||
    /(^|_)(spawn|create|start|launch)_?subagent$/.test(value) ||
    /(^|_)subagent$/.test(value)
  );
}

export function isChatBarSubagent(tool: {
  name: string;
  kind?: string;
  subagent?: { agentId?: string; chatId?: string } | null;
}) {
  if (isSubagentControlName(tool.name)) return false;
  if (isSubchatSendName(tool.name)) return Boolean(tool.subagent?.agentId && tool.subagent?.chatId);
  if (isSubagentSpawnName(tool.name)) return true;
  return tool.kind === "subagent" && Boolean(tool.subagent?.agentId || tool.subagent?.chatId);
}

/** Real Metis child chats live in the regular sidebar tree. Their tool
 * rows can lack chat metadata while streaming or in persisted traces; do not
 * present those rows as if they were separate provider-native agents. */
export function isSidebarSubagentTrace(tool: Parameters<typeof isChatBarSubagent>[0]) {
  const name = normalizeToolName(tool.name);
  return !tool.subagent?.chatId
    && !/(?:^|[_./:])(?:delegate_subagent|subchat_send)$/.test(name)
    && isChatBarSubagent(tool);
}

export function dedupeChatBarSubagents<T extends {
  id: string;
  subagent?: { agentId?: string; chatId?: string } | null;
}>(tools: T[]): T[] {
  const entries = new Map<string, T>();
  for (const tool of tools) {
    const chatId = tool.subagent?.chatId;
    const key = chatId ? `chat:${chatId}` : `run:${tool.subagent?.agentId || tool.id}`;
    // Preserve row position but display the latest run for a reusable chat.
    const previous = entries.get(key);
    if (!previous || (chatId && previous.subagent?.agentId !== tool.subagent?.agentId)) entries.set(key, tool);
  }
  return [...entries.values()];
}

export function isChildRunLive(status?: string | null) {
  const value = String(status || "").toLowerCase();
  return value === "running" || value === "paused" || value.startsWith("waiting");
}

export function isBarSubagentLive(
  tool: {
    status?: string;
    sourceMessageCreatedAt?: string;
    sourceMessageIsLatestAssistant?: boolean;
    subagent?: { chatId?: string } | null;
  },
  childStatus?: string,
  toolRunning?: (status?: string) => boolean,
) {
  if (isChildRunLive(childStatus)) return true;
  if (childStatus && !isChildRunLive(childStatus)) return false;
  if (toolRunning?.(tool.status) || ["running", "in_progress", "pending"].includes(String(tool.status || "").toLowerCase())) {
    return true;
  }
  if (!tool.subagent?.chatId) return false;
  const createdAt = Date.parse(tool.sourceMessageCreatedAt || "");
  const stale =
    !tool.sourceMessageIsLatestAssistant &&
    Number.isFinite(createdAt) &&
    Date.now() - createdAt > 15 * 60_000;
  return !stale;
}
