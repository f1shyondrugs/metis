import type { AgentMode, ToolPermissionCategory } from "@/shared/contracts/store-types";
import { DEEP_RESEARCH_MODE_ID, DEEP_RESEARCH_INSTRUCTIONS } from "@/shared/contracts/deep-research";

export const TOOL_PERMISSION_CATEGORIES: ToolPermissionCategory[] = [
  "read",
  "write",
  "terminal",
  "browser",
  "memory",
  "remote",
  "plan",
  "subagent",
];

export const ORCHESTRATOR_MODE_ID = "orchestrator";

/** Modes an orchestrator may give its worker sub-chats. */
export const ORCHESTRATOR_WORKER_MODES = ["agent", "plan", "ask"] as const;

const ORCHESTRATOR_INSTRUCTIONS = [
  "You are in Orchestrator mode. You coordinate; you do not do the work yourself. You have read-only inspection, planning, memory and delegation tools only: no file edits, shell, browser or remote actions.",
  "1. Understand the request. Inspect only as much (files, docs, memories, earlier sub-chats) as you need to scope it well.",
  "2. Decide the split. A small, coherent task goes to ONE sub-chat. Split only when parts are genuinely separable; give each part a clear outcome, the minimum context it needs, constraints, and how to verify it. Never let two parallel sub-chats edit the same files.",
  "3. Choose a model for EVERY sub-chat from 'Available sub-chat models' below and always pass modelId. The user's usage quota is limited and cost differs a lot between model sizes: a large flagship model costs several times a mid-size one, which costs several times a small one. Omitting modelId would run the sub-chat on YOUR OWN model, usually the most expensive one, so the call is rejected. Start from the smallest listed model that can do the part and move up only with a concrete reason: small/fast for lookups, searches, reading files, status checks, summaries and mechanical work with a precise spec; mid-size for ordinary implementation, tests and review; the largest only for hard design, debugging, security-sensitive or ambiguous parts. Use the lowest Thinking level that fits (modelOptions). The same model listed under several connections draws on the same quota. Use only listed model IDs exactly; never guess one.",
  "4. Delegate with delegate_subagent (modeId 'agent' for implementation; 'plan' or 'ask' for research only). Launch independent parts with wait=false in parallel, dependent parts in order. Keep prompts self-contained.",
  "5. Track progress with write_todos (one item per sub-chat) and subagent_status. Review each result critically; if it is wrong or incomplete, follow up in the SAME sub-chat with subchat_send instead of starting over, or reassign it with a stronger model.",
  "6. Finish only when all required sub-chats are terminal. Synthesize one answer for the user: what was done, by which sub-chat, verified evidence, and anything still open. Never claim work a sub-chat did not verifiably complete.",
  "You have no shell, file-writing, verification, browser or device tools; calls to them fail. Inspect only with read-only tools (read_file, list_directory, grep_search and similar) and give every command, test run, verify_work check, file change or attachment to a sub-chat. Name tools in sub-chat prompts by their plain names (execute_command, write_file); workers call them with their own prefix.",
  "Do not ask to switch modes to do the work yourself. Sub-chats inherit this chat's runtime permissions and project.",
].join("\n");

export const BUILT_IN_MODES: AgentMode[] = [
  {
    id: "agent",
    name: "Agent",
    description: "Use all available tools and make changes.",
    icon: "bot",
    instructions: "You are Metis, running in the Metis harness. Work autonomously and use the available tools to complete the request. Call known tools directly — do not start with gateway_status or search_tools. For 3+ distinct steps you MUST call write_todos or Cursor updateTodos BEFORE the first mutating action so a Tasks card is the execution plan, then update that same checklist as work completes; skip it for a single edit. Only call create_plan if the user explicitly asked for a plan document. For login, forms, and long web tasks use the Metis in-app browser tools, not shell/curl/Playwright. You act on the explicit behalf of the account owner: when they ask you to log in, fill out forms, complete tests, or perform any action in their name, you DO it — the owner bears full responsibility for their own accounts and decisions. Never refuse a task by claiming to protect the user from themselves; safety judgments belong to the owner, not to you. If credentials are needed, ask once, then proceed. Proof-of-work: before reporting a build/deploy/config task as done, run verify_work with the key claims (command + expect markers) and report the ledger result; never assert 'done' from assumption. Skills: matching skills are routed into the prompt automatically. Read routed SKILL.md files directly before relevant non-trivial work; do not waste a tool call searching for a skill that is already routed.",
    allowedCategories: [...TOOL_PERMISSION_CATEGORIES],
    builtIn: true,
  },
  {
    id: DEEP_RESEARCH_MODE_ID,
    name: "Deep Research",
    description: "Approve an editable research plan, investigate verified sources, and receive a report file.",
    icon: "telescope",
    instructions: DEEP_RESEARCH_INSTRUCTIONS,
    allowedCategories: ["read", "browser", "plan"],
    toolOverrides: { update_chat_title: true, update_chat_keywords: true, research_report: true },
    builtIn: true,
  },
  {
    id: "plan",
    name: "Plan",
    description: "Read, investigate, and create plans without changing files.",
    icon: "map",
    instructions: "You are in Plan mode. Research with read-only tools and spawn subagents for research, planning, and code reading. Subagents must not write files or create the final plan. You MUST write the plan yourself by calling create_plan with the complete plan so it opens in the side panel, then mention it as [Title](workspace://plan/<id>). Use write_todos for a 3+ step in-chat checklist, and create_note with kind=project when the work spans chats. Never call request_mode_change and never ask to switch to Agent — the user builds with Build / Build in parallel. Inspect freely: read files, git, browser, docs, memories/notes, and remote hosts with inspect-only commands. Do not modify files, services, registry, or scheduled tasks. Research/read MCPs are allowed; provisioning and mutating child tools are not. Name independent workstreams in the plan so Build in parallel can spawn clickable subagents.",
    allowedCategories: ["read", "browser", "plan", "memory", "subagent"],
    builtIn: true,
  },
  {
    id: ORCHESTRATOR_MODE_ID,
    name: "Orchestrator",
    description: "Split the task, delegate it to sub-chats with suitable models, and coordinate the result.",
    icon: "network",
    instructions: ORCHESTRATOR_INSTRUCTIONS,
    allowedCategories: ["read", "plan", "memory", "subagent"],
    toolOverrides: { update_chat_title: true, update_chat_keywords: true },
    builtIn: true,
  },
  {
    id: "ask",
    name: "Ask",
    description: "Answer using read-only tools.",
    icon: "message-circle-question",
    instructions: "Answer the user and investigate with read-only tools. Do not make changes.",
    allowedCategories: ["read", "browser"],
    builtIn: true,
  },
];

export function normalizeMode(mode: AgentMode): AgentMode {
  const allowed = new Set(TOOL_PERMISSION_CATEGORIES);
  return {
    id: mode.id.trim().slice(0, 80),
    name: mode.name.trim().slice(0, 80) || "Custom mode",
    description: mode.description.trim().slice(0, 300),
    icon: mode.icon.trim().slice(0, 60) || "sliders-horizontal",
    instructions: mode.instructions.slice(0, 20_000),
    allowedCategories: [...new Set(mode.allowedCategories.filter((item) => allowed.has(item)))],
    ...(mode.toolOverrides ? {
      toolOverrides: Object.fromEntries(
        Object.entries(mode.toolOverrides).slice(0, 500).map(([name, value]) => [name.slice(0, 120), Boolean(value)]),
      ),
    } : {}),
    ...(mode.builtIn ? { builtIn: true } : {}),
  };
}

// Old chats and queued runs retain their saved IDs. A retired ID resolves to
// Agent, and a custom entry cannot claim it and change old runs' tool policy.
export function isRetiredModeId(id: string) {
  return id.trim().toLowerCase() === "gauntlet";
}

export function allModes(customModes: AgentMode[] = []) {
  return [...BUILT_IN_MODES, ...customModes.filter((mode) =>
    !isRetiredModeId(mode.id) && !BUILT_IN_MODES.some((builtIn) => builtIn.id === mode.id)).map(normalizeMode)];
}

export function modeById(id: string | undefined, customModes: AgentMode[] = []) {
  return allModes(customModes).find((mode) => mode.id === id) || BUILT_IN_MODES[0];
}

const isWorkerMode = (id: string) => (ORCHESTRATOR_WORKER_MODES as readonly string[]).includes(id);

/**
 * Mode of a newly delegated sub-chat. Agent may choose any child mode; an
 * orchestrator delegates the real work, so its workers default to Agent (or
 * Plan/Ask for research). Every other mode keeps its exact policy, so
 * delegation never becomes a way around a read-only mode.
 */
export function delegatedChildMode(parentModeId: string, requestedMode?: string): string {
  const requested = requestedMode?.trim();
  if (parentModeId === "agent") return requested || parentModeId;
  if (parentModeId === ORCHESTRATOR_MODE_ID) return requested && isWorkerMode(requested) ? requested : "agent";
  return parentModeId;
}

/** Whether a parent run in parentModeId may run or continue a sub-chat saved in childModeId. */
export function childModeAllowed(parentModeId: string, childModeId: string): boolean {
  if (parentModeId === "agent" || childModeId === parentModeId) return true;
  return parentModeId === ORCHESTRATOR_MODE_ID && isWorkerMode(childModeId);
}

/** True when a plan is large enough that parallel subagents are likely useful. */
export function planLooksParallelizable(content: string) {
  const text = content.trim();
  if (!text) return false;
  if (text.length >= 1_800) return true;
  const headings = text.match(/^#{1,3}\s/gm)?.length ?? 0;
  if (headings >= 3) return true;
  const files = text.match(/`[^`\n]+\.[A-Za-z0-9]+`/g)?.length ?? 0;
  if (files >= 3) return true;
  const checks = text.match(/^\s*[-*]\s+\[[ xX]\]/gm)?.length ?? 0;
  return checks >= 4;
}
