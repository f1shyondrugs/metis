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

type SubagentWaitTool = {
  name: string;
  status?: string;
  result?: unknown;
  input?: string;
  subagent?: { agentId?: string; chatId?: string; title?: string } | null;
};
type SubagentWaitTarget = { agentId?: string; chatId?: string; title?: string };

function waitInput(tool: SubagentWaitTool): Record<string, unknown> {
  try {
    const value = JSON.parse(tool.input || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/**
 * A running tool call that blocks the parent agent until a delegated sub-chat
 * finishes (a blocking status poll, wait_for on a child, or a waiting
 * delegation). Returns null for every other tool.
 */
export function subagentWaitTarget(
  tool: SubagentWaitTool,
  running: (status?: string) => boolean = (status) => ["running", "in_progress", "pending"].includes(String(status || "").toLowerCase()),
): SubagentWaitTarget | null {
  if (!running(tool.status) || tool.result !== undefined) return null;
  const name = normalizeToolName(tool.name);
  const input = waitInput(tool);
  if (/(?:^|_)subagent_status$/.test(name)) return Number(input.waitMs) > 0 ? { agentId: text(input.agentId) } : null;
  if (/(?:^|_)wait_for$/.test(name)) return input.event === "subagent.terminal" ? { agentId: text(input.targetId) } : null;
  if (/(?:^|_)(?:delegate_subagent|subchat_send)$/.test(name)) {
    if (input.wait === false) return null;
    return {
      agentId: tool.subagent?.agentId,
      chatId: text(input.chatId) ?? tool.subagent?.chatId,
      title: text(input.title) ?? tool.subagent?.title,
    };
  }
  return null;
}

/**
 * Status line for a parent that is only waiting on its sub-chats, so the chat
 * does not look stuck. Titles come from the delegations already in the chat.
 */
export function subagentWaitActivity(
  tools: ReadonlyArray<SubagentWaitTool>,
  delegations: ReadonlyArray<{ subagent?: { agentId?: string; chatId?: string; title?: string } | null }>,
  running?: (status?: string) => boolean,
): { label: string; key: string } | null {
  const targets = tools.map((tool) => subagentWaitTarget(tool, running)).filter((target): target is SubagentWaitTarget => Boolean(target));
  if (!targets.length) return null;
  const known = (target: SubagentWaitTarget) => delegations.find((item) => (
    (target.agentId && item.subagent?.agentId === target.agentId) || (target.chatId && item.subagent?.chatId === target.chatId)
  ))?.subagent;
  const resolved = targets.map((target) => {
    const match = known(target);
    return { id: target.agentId || target.chatId || match?.agentId || "", title: target.title || match?.title };
  });
  const ids = [...new Set(resolved.map((target) => target.id).filter(Boolean))];
  const key = `subagent-wait:${ids.join(",") || "any"}`;
  const titled = [...new Set(resolved.map((target) => target.title).filter((title): title is string => Boolean(title)))];
  if (ids.length > 1 || titled.length > 1) return { label: `Waiting for ${Math.max(ids.length, titled.length)} sub-chats to finish`, key };
  if (titled.length === 1) return { label: `Waiting for sub-chat “${titled[0]}” to finish`, key };
  return { label: "Waiting for sub-chat to finish", key };
}
