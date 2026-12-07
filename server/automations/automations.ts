import {normalizeAutomationIcon} from "@/server/automations/automation-icon";
import { randomUUID } from "node:crypto";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { appendIndexedMessageInTransaction, appendMessage, createChat, deleteChat, getChat, getGlobalModelSettings, saveChat } from "@/server/db/db-store";
import { enqueueJob, getActiveJob, getJob } from "@/server/db/db-jobs";
import { getProject } from "@/server/projects/projects";
import { getProjectAgentForChat } from "@/server/projects/project-team";

export const MAX_ACTIVE_AUTOMATIONS = 20;
export const MIN_AUTOMATION_INTERVAL_MINUTES = 60;
export const DEFAULT_AUTOMATION_MAX_RUN_MINUTES = 24 * 60;
export const MAX_AUTOMATION_MAX_RUN_MINUTES = 7 * 24 * 60;

export type AutomationStatus = "active" | "paused" | "completed" | "error";
export type AutomationCreator = "user" | "agent";
export type AutomationSchedule =
  | { kind: "once"; at: string }
  | { kind: "interval"; everyMinutes: number }
  | { kind: "days"; everyDays: number }
  | { kind: "monthly"; dayOfMonth: number };

export type AutomationGraphNode = {
  id: string;
  kind: "trigger" | "agent" | "tools";
  label: string;
  x: number;
  y: number;
  config?: Record<string, unknown>;
};

export type AutomationGraphEdge = {
  id: string;
  source: string;
  target: string;
};

export type AutomationGraph = {
  version: 1;
  nodes: AutomationGraphNode[];
  edges: AutomationGraphEdge[];
};

export type Automation = {
  id: string;
  icon?: string | null;
  ownerId: string;
  /** Context/source chat. Ordinary runs are isolated; project agents run in their durable chat. */
  chatId: string;
  chatTitle?: string;
  projectId?: string | null;
  name: string;
  prompt: string;
  creator: AutomationCreator;
  modeId?: string;
  modelId?: string;
  extendedModelId?: string;
  modelParams?: Array<{ id: string; value: string }>;
  extendedModelParams?: Array<{ id: string; value: string }>;
  maxRunMinutes: number;
  graph: AutomationGraph;
  schedule: AutomationSchedule;
  deleteAfterCompletion: boolean;
  timezone: string;
  status: AutomationStatus;
  nextRunAt?: string;
  lastRunAt?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
  runs?: AutomationRun[];
};

export type AutomationRun = {
  id: string;
  automationId: string;
  jobId?: string;
  chatId: string;
  trigger: "scheduled" | "manual";
  status: "queued" | "running" | "completed" | "error" | "cancelled";
  startedAt?: string;
  completedAt?: string;
  resultPreview?: string;
  error?: string;
  createdAt: string;
  manual?: boolean;
};

type AutomationRow = {
  id: string;
  icon?: string | null;
  owner_id: string;
  chat_id: string;
  chat_title?: string;
  project_id?: string | null;
  name: string;
  prompt: string;
  creator?: AutomationCreator | null;
  mode_id: string | null;
  model_id: string | null;
  extended_model_id: string | null;
  model_params_json?: string | null;
  extended_model_params_json?: string | null;
  max_run_minutes?: number | null;
  graph_json?: string | null;
  schedule_kind: "once" | "interval";
  schedule_value: string;
  delete_after_completion: number;
  timezone: string;
  status: AutomationStatus;
  next_run_at: string | null;
  last_run_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

const iso = () => new Date().toISOString();

export function parseAutomationModelParams(value: unknown, field = "modelParams"): Array<{ id: string; value: string }> {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error(`${field} must be an array.`);
  const seen = new Set<string>();
  const result: Array<{ id: string; value: string }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { id?: unknown; value?: unknown };
    const id = typeof record.id === "string" ? record.id.trim().slice(0, 80) : "";
    const paramValue = typeof record.value === "string" ? record.value.trim().slice(0, 120) : "";
    if (!id || !paramValue || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, value: paramValue });
    if (result.length >= 20) break;
  }
  return result;
}

export function modelParamsPatchFromBody(body: Record<string, unknown>) {
  if (!Object.prototype.hasOwnProperty.call(body, "modelParams")) return {};
  return { modelParams: parseAutomationModelParams(body.modelParams) };
}

export function extendedModelParamsPatchFromBody(body: Record<string, unknown>) {
  if (!Object.prototype.hasOwnProperty.call(body, "extendedModelParams")) return {};
  return { extendedModelParams: parseAutomationModelParams(body.extendedModelParams, "extendedModelParams") };
}

function scheduleLabel(schedule: AutomationSchedule) {
  if (schedule.kind === "once") return "One-time";
  if (schedule.kind === "days") return `Every ${schedule.everyDays} day${schedule.everyDays === 1 ? "" : "s"}`;
  if (schedule.kind === "monthly") return `Monthly · day ${schedule.dayOfMonth}`;
  return `Every ${schedule.everyMinutes} min`;
}

function defaultGraph(input: {
  schedule: AutomationSchedule;
  prompt: string;
  modeId?: string;
  modelId?: string;
  extendedModelId?: string;
  modelParams?: Array<{ id: string; value: string }>;
  extendedModelParams?: Array<{ id: string; value: string }>;
  maxRunMinutes: number;
}): AutomationGraph {
  return {
    version: 1,
    nodes: [
      {
        id: "trigger",
        kind: "trigger",
        label: "Trigger",
        x: 24,
        y: 56,
        config: { schedule: input.schedule, summary: scheduleLabel(input.schedule) },
      },
      {
        id: "agent",
        kind: "agent",
        label: "Agent",
        x: 216,
        y: 56,
        config: {
          prompt: input.prompt,
          modeId: input.modeId || "agent",
          modelId: input.modelId,
          extendedModelId: input.extendedModelId,
          modelParams: input.modelParams,
          extendedModelParams: input.extendedModelParams,
          maxRunMinutes: input.maxRunMinutes,
        },
      },
      {
        id: "tools",
        kind: "tools",
        label: "Tools & MCPs",
        x: 408,
        y: 56,
        config: { mcp: "all", browser: true, persistentBrowser: true },
      },
    ],
    edges: [
      { id: "trigger-agent", source: "trigger", target: "agent" },
      { id: "agent-tools", source: "agent", target: "tools" },
    ],
  };
}

function normalizeGraph(value: unknown, fallback: AutomationGraph): AutomationGraph {
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Partial<AutomationGraph>;
  if (candidate.version !== 1 || !Array.isArray(candidate.nodes) || !Array.isArray(candidate.edges)) return fallback;
  const nodes = candidate.nodes.flatMap((node) => {
    if (!node || typeof node !== "object") return [];
    const item = node as Partial<AutomationGraphNode>;
    if (!item.id || !item.label || !["trigger", "agent", "tools"].includes(String(item.kind))) return [];
    return [{
      id: String(item.id).slice(0, 100),
      kind: item.kind as AutomationGraphNode["kind"],
      label: String(item.label).slice(0, 120),
      x: Number.isFinite(Number(item.x)) ? Number(item.x) : 0,
      y: Number.isFinite(Number(item.y)) ? Number(item.y) : 0,
      ...(item.config && typeof item.config === "object" ? { config: item.config as Record<string, unknown> } : {}),
    }];
  }).slice(0, 40);
  if (!nodes.length) return fallback;
  const ids = new Set(nodes.map((node) => node.id));
  const edges = candidate.edges.flatMap((edge) => {
    if (!edge || typeof edge !== "object") return [];
    const item = edge as Partial<AutomationGraphEdge>;
    if (!item.id || !item.source || !item.target || !ids.has(String(item.source)) || !ids.has(String(item.target))) return [];
    return [{ id: String(item.id).slice(0, 100), source: String(item.source), target: String(item.target) }];
  }).slice(0, 80);
  return { version: 1, nodes, edges };
}

function scheduleFromStorage(kind: AutomationRow["schedule_kind"], value: string): AutomationSchedule {
  if (kind === "once") return { kind: "once", at: value };
  if (value.startsWith("days:")) return { kind: "days", everyDays: Number(value.slice(5)) };
  if (value.startsWith("monthly:")) return { kind: "monthly", dayOfMonth: Number(value.slice(8)) };
  return { kind: "interval", everyMinutes: Number(value) };
}

function scheduleStorage(schedule: AutomationSchedule): { kind: "once" | "interval"; value: string } {
  if (schedule.kind === "once") return { kind: "once", value: schedule.at };
  if (schedule.kind === "days") return { kind: "interval", value: `days:${schedule.everyDays}` };
  if (schedule.kind === "monthly") return { kind: "interval", value: `monthly:${schedule.dayOfMonth}` };
  return { kind: "interval", value: String(schedule.everyMinutes) };
}

function normalizeMaxRunMinutes(value: unknown) {
  const minutes = Math.floor(Number(value ?? DEFAULT_AUTOMATION_MAX_RUN_MINUTES));
  if (!Number.isFinite(minutes)) return DEFAULT_AUTOMATION_MAX_RUN_MINUTES;
  return Math.max(5, Math.min(minutes, MAX_AUTOMATION_MAX_RUN_MINUTES));
}

function rowToAutomation(row: AutomationRow): Automation {
  const schedule = scheduleFromStorage(row.schedule_kind, row.schedule_value);
  const maxRunMinutes = normalizeMaxRunMinutes(row.max_run_minutes);
  let parsedParams: unknown;
  try { parsedParams = row.model_params_json ? JSON.parse(row.model_params_json) : []; } catch { parsedParams = []; }
  const modelParams = parseAutomationModelParams(parsedParams);
  let parsedExtendedParams: unknown;
  try { parsedExtendedParams = row.extended_model_params_json ? JSON.parse(row.extended_model_params_json) : []; } catch { parsedExtendedParams = []; }
  const extendedModelParams = parseAutomationModelParams(parsedExtendedParams, "extendedModelParams");
  const fallbackGraph = defaultGraph({
    schedule,
    prompt: row.prompt,
    modeId: row.mode_id || undefined,
    modelId: row.model_id || undefined,
    extendedModelId: row.extended_model_id || undefined,
    modelParams,
    extendedModelParams,
    maxRunMinutes,
  });
  let parsedGraph: unknown;
  try { parsedGraph = row.graph_json ? JSON.parse(row.graph_json) : undefined; } catch { parsedGraph = undefined; }
  return {
    id: row.id,
    icon: row.icon ?? null,
    ownerId: row.owner_id,
    chatId: row.chat_id,
    ...(row.chat_title ? { chatTitle: row.chat_title } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    name: row.name,
    prompt: row.prompt,
    creator: row.creator === "agent" ? "agent" : "user",
    ...(row.mode_id ? { modeId: row.mode_id } : {}),
    ...(row.model_id ? { modelId: row.model_id } : {}),
    ...(row.extended_model_id ? { extendedModelId: row.extended_model_id } : {}),
    ...(modelParams.length ? { modelParams } : {}),
    ...(extendedModelParams.length ? { extendedModelParams } : {}),
    maxRunMinutes,
    graph: normalizeGraph(parsedGraph, fallbackGraph),
    schedule,
    deleteAfterCompletion: schedule.kind === "once" && row.delete_after_completion === 1,
    timezone: row.timezone,
    status: row.status,
    ...(row.next_run_at ? { nextRunAt: row.next_run_at } : {}),
    ...(row.last_run_at ? { lastRunAt: row.last_run_at } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listAutomationRuns(automationId: string, ownerId: string, limit = 50): AutomationRun[] {
  const rows = getDatabase().prepare(
    `SELECT r.id, r.automation_id as automationId, r.job_id as jobId, r.chat_id as chatId,
            r.trigger_type as trigger, r.status, r.started_at as startedAt, r.completed_at as completedAt,
            r.result_preview as resultPreview, r.error, r.created_at as createdAt, r.manual as manual
     FROM automation_runs r
     JOIN automations a ON a.id = r.automation_id
     WHERE r.automation_id = ? AND a.owner_id = ?
     ORDER BY r.created_at DESC LIMIT ?`,
  ).all(automationId, ownerId, Math.max(1, Math.min(limit, 250))) as unknown as Array<AutomationRun & { manual?: number | boolean }>;
  return rows.map((run) => {
    const { manual: manualFlag, ...rest } = run;
    const trigger = rest.trigger === "manual" ? "manual" : "scheduled";
    return {
      ...rest,
      trigger,
      ...(rest.jobId ? { jobId: String(rest.jobId) } : {}),
      ...(rest.resultPreview ? { resultPreview: String(rest.resultPreview) } : {}),
      ...(rest.error ? { error: String(rest.error) } : {}),
      ...(trigger === "manual" || Number(manualFlag) === 1 ? { manual: true } : {}),
    };
  });
}

function validateSchedule(schedule: AutomationSchedule): AutomationSchedule {
  if (schedule.kind === "once") {
    const at = new Date(schedule.at);
    if (!Number.isFinite(at.getTime())) throw new Error("Invalid one-time schedule.");
    if (at.getTime() <= Date.now()) throw new Error("The scheduled time must be in the future.");
    return { kind: "once", at: at.toISOString() };
  }
  if (schedule.kind === "days") {
    const everyDays = Math.floor(Number(schedule.everyDays));
    if (!Number.isFinite(everyDays) || everyDays < 1) throw new Error("The day interval must be at least 1 day.");
    return { kind: "days", everyDays: Math.min(everyDays, 3650) };
  }
  if (schedule.kind === "monthly") {
    const dayOfMonth = Math.floor(Number(schedule.dayOfMonth));
    if (!Number.isFinite(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
      throw new Error("The day of the month must be between 1 and 31.");
    }
    return { kind: "monthly", dayOfMonth };
  }
  const everyMinutes = Math.floor(Number(schedule.everyMinutes));
  if (!Number.isFinite(everyMinutes) || everyMinutes < MIN_AUTOMATION_INTERVAL_MINUTES) {
    throw new Error(`Recurring automations must run at least every ${MIN_AUTOMATION_INTERVAL_MINUTES} minutes.`);
  }
  return { kind: "interval", everyMinutes: Math.min(everyMinutes, 365 * 24 * 60) };
}

function nextRunFor(schedule: AutomationSchedule, from = Date.now()) {
  if (schedule.kind === "once") return schedule.at;
  if (schedule.kind === "interval") return new Date(from + schedule.everyMinutes * 60_000).toISOString();
  if (schedule.kind === "days") return new Date(from + schedule.everyDays * 24 * 60 * 60_000).toISOString();
  const current = new Date(from);
  const targetDay = schedule.dayOfMonth;
  const candidate = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), targetDay, 0, 0, 0, 0));
  if (candidate.getTime() <= from) candidate.setUTCMonth(candidate.getUTCMonth() + 1, targetDay);
  if (candidate.getUTCDate() !== targetDay) candidate.setUTCDate(0);
  return candidate.toISOString();
}

function activeCount(ownerId: string) {
  return Number((getDatabase().prepare(
    "SELECT COUNT(*) as count FROM automations WHERE owner_id = ? AND status = 'active'",
  ).get(ownerId) as { count?: number }).count || 0);
}

function hasActiveRun(automationId: string) {
  return Boolean(getDatabase().prepare(
    "SELECT 1 as ok FROM automation_runs WHERE automation_id = ? AND status IN ('queued', 'running') LIMIT 1",
  ).get(automationId));
}

/** Resolve the target before creating any chat, with the same rules for UI and MCP. */
function resolveAutomationTarget(ownerId: string, chatId: string | undefined, projectId?: string | null, allowLegacyUnassignedContext = false) {
  const chat = chatId ? getChat(chatId, ownerId) : null;
  if (chatId && (!chat || chat.incognito || chat.archived || chat.automationRunId)) {
    throw new Error("Select an available non-incognito context chat.");
  }
  const id = projectId === undefined ? chat?.projectId : projectId?.trim() || undefined;
  const project = id ? getProject(id, ownerId) : null;
  if (id && !project) throw new Error("Project not found.");
  // Older releases could save a normal project on the automation while leaving
  // its context chat unassigned. Preserve those runs, while new destinations are strict.
  const legacyContext = allowLegacyUnassignedContext && project?.mode !== "agents" && !chat?.projectId;
  if (chat && (chat.projectId || undefined) !== id && !legacyContext) throw new Error("The selected chat must belong to the selected project.");
  const agent = chat ? getProjectAgentForChat(chat.id, ownerId) : null;
  if (project?.mode === "agents" && (!agent || agent.projectId !== id || agent.archivedAt)) {
    throw new Error("Select an active agent in this project.");
  }
  if (chat && !agent && chat.ownerId !== ownerId) throw new Error("Select a context chat you own.");
  if (agent && (!project || project.mode !== "agents" || agent.archivedAt)) {
    throw new Error("Select an available project agent.");
  }
  return { chat, projectId: id, agent };
}

export function deleteAfterCompletionPatchFromBody(body: Record<string, unknown>) {
  if (!Object.hasOwn(body, "deleteAfterCompletion")) return {};
  if (typeof body.deleteAfterCompletion !== "boolean") throw new Error("Delete after completion must be true or false.");
  return { deleteAfterCompletion: body.deleteAfterCompletion };
}

export function createAutomation(input: {
  ownerId: string;
  chatId?: string;
  name: string;
  icon?: string | null;
  prompt: string;
  creator?: AutomationCreator;
  modeId?: string;
  modelId?: string;
  extendedModelId?: string;
  modelParams?: Array<{ id: string; value: string }>;
  extendedModelParams?: Array<{ id: string; value: string }>;
  maxRunMinutes?: number;
  graph?: AutomationGraph;
  schedule: AutomationSchedule;
  deleteAfterCompletion?: boolean;
  timezone?: string;
  projectId?: string | null;
}) {
  const icon=normalizeAutomationIcon(input.icon);
  const name = input.name.trim().slice(0, 200);
  const prompt = input.prompt.trim().slice(0, 100_000);
  if (!name || !prompt) throw new Error("Automation name and prompt are required.");
  const schedule = validateSchedule(input.schedule);
  if (input.deleteAfterCompletion === true && schedule.kind !== "once") throw new Error("Only one-time automations can be deleted after completion.");
  if (activeCount(input.ownerId) >= MAX_ACTIVE_AUTOMATIONS) {
    throw new Error(`Maximum ${MAX_ACTIVE_AUTOMATIONS} active automations reached.`);
  }
  const target = resolveAutomationTarget(input.ownerId, input.chatId, input.projectId);
  const now = iso();
  const id = randomUUID();
  const storedSchedule = scheduleStorage(schedule);
  const maxRunMinutes = normalizeMaxRunMinutes(input.maxRunMinutes);
  const modeId = input.modeId?.trim().slice(0, 100) || "agent";
  const modelId = input.modelId?.trim().slice(0, 300) || null;
  const extendedModelId = input.extendedModelId?.trim().slice(0, 300) || null;
  const modelParams = parseAutomationModelParams(input.modelParams);
  const extendedModelParams = extendedModelId
    ? parseAutomationModelParams(input.extendedModelParams, "extendedModelParams")
    : [];
  const fallbackGraph = defaultGraph({
    schedule,
    prompt,
    modeId,
    modelId: modelId || undefined,
    extendedModelId: extendedModelId || undefined,
    modelParams,
    extendedModelParams,
    maxRunMinutes,
  });
  const graph = normalizeGraph(input.graph, fallbackGraph);
  const chat = target.chat || createChat(`Automation · ${name}`, undefined, input.ownerId, undefined, { projectId: target.projectId });
  getDatabase().prepare(
    `INSERT INTO automations
      (id, owner_id, chat_id, project_id, name, icon, prompt, creator, mode_id, model_id, extended_model_id,
       max_run_minutes, graph_json, model_params_json, extended_model_params_json, schedule_kind, schedule_value, timezone, delete_after_completion, status, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
  ).run(
    id,
    input.ownerId,
    chat.id,
    target.projectId || null,
    name,
    icon,
    prompt,
    input.creator === "agent" ? "agent" : "user",
    modeId,
    modelId,
    extendedModelId,
    maxRunMinutes,
    JSON.stringify(graph),
    JSON.stringify(modelParams),
    JSON.stringify(extendedModelParams),
    storedSchedule.kind,
    storedSchedule.value,
    input.timezone?.trim().slice(0, 80) || "UTC",
    input.deleteAfterCompletion === true ? 1 : 0,
    schedule.kind === "once" ? schedule.at : nextRunFor(schedule),
    now,
    now,
  );
  return getAutomation(id, input.ownerId)!;
}

export function getAutomation(id: string, ownerId: string, includeRuns = true): Automation | null {
  const row = getDatabase().prepare(
    `SELECT a.*, c.data ->> '$.title' as chat_title
     FROM automations a
     LEFT JOIN chats c ON c.id = a.chat_id
     WHERE a.id = ? AND a.owner_id = ?`,
  ).get(id, ownerId) as AutomationRow | undefined;
  if (!row) return null;
  const automation = rowToAutomation(row);
  return includeRuns ? { ...automation, runs: listAutomationRuns(id, ownerId, 100) } : automation;
}

export function listAutomations(ownerId: string,includeRuns=true) {
  const rows = getDatabase().prepare(
    `SELECT a.*, c.data ->> '$.title' as chat_title
     FROM automations a
     LEFT JOIN chats c ON c.id = a.chat_id
     WHERE a.owner_id = ?
     ORDER BY CASE a.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,
              COALESCE(a.next_run_at, a.updated_at), a.updated_at DESC`,
  ).all(ownerId) as AutomationRow[];
  return rows.map((row) => {
    const automation = rowToAutomation(row);
    return includeRuns ? { ...automation, runs: listAutomationRuns(automation.id, ownerId, 6) } : automation;
  });
}

export function updateAutomation(
  id: string,
  ownerId: string,
  patch: Partial<Pick<Automation, "name" | "icon" | "prompt" | "schedule" | "deleteAfterCompletion" | "timezone" | "chatId" | "modeId" | "modelId" | "extendedModelId" | "modelParams" | "extendedModelParams" | "maxRunMinutes" | "graph" | "projectId">>,
) {
  const current = getAutomation(id, ownerId, false);
  if (!current) return null;
  const icon=patch.icon!==undefined?normalizeAutomationIcon(patch.icon):current.icon??null;
  if(Object.keys(patch).length===1&&Object.hasOwn(patch,"icon")){
    getDatabase().prepare("UPDATE automations SET icon=?,updated_at=? WHERE id=? AND owner_id=?").run(icon,iso(),id,ownerId);
    return getAutomation(id,ownerId);
  }
  const schedule = patch.schedule ? validateSchedule(patch.schedule) : current.schedule;
  if (patch.deleteAfterCompletion === true && schedule.kind !== "once") throw new Error("Only one-time automations can be deleted after completion.");
  const deleteAfterCompletion = schedule.kind === "once" && (patch.deleteAfterCompletion ?? current.deleteAfterCompletion) === true;
  if (Object.keys(patch).length === 1 && Object.hasOwn(patch, "deleteAfterCompletion")) {
    getDatabase().prepare("UPDATE automations SET delete_after_completion = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
      .run(deleteAfterCompletion ? 1 : 0, iso(), id, ownerId);
    return getAutomation(id, ownerId);
  }
  const target = resolveAutomationTarget(ownerId, patch.chatId !== undefined ? patch.chatId : current.chatId, patch.projectId !== undefined ? patch.projectId : current.projectId);
  const now = iso();
  const storedSchedule = scheduleStorage(schedule);
  const nextRunAt = patch.schedule
    ? schedule.kind === "once" ? schedule.at : nextRunFor(schedule)
    : current.nextRunAt || (schedule.kind === "once" ? schedule.at : nextRunFor(schedule));
  const name = patch.name?.trim().slice(0, 200) || current.name;
  const prompt = patch.prompt?.trim().slice(0, 100_000) || current.prompt;
  const modeId = patch.modeId !== undefined ? patch.modeId.trim().slice(0, 100) || "agent" : current.modeId || "agent";
  const modelId = patch.modelId !== undefined ? patch.modelId.trim().slice(0, 300) || null : current.modelId || null;
  const extendedModelId = patch.extendedModelId !== undefined ? patch.extendedModelId.trim().slice(0, 300) || null : current.extendedModelId || null;
  const modelParams = patch.modelParams !== undefined ? parseAutomationModelParams(patch.modelParams) : current.modelParams || [];
  const extendedModelParams = !extendedModelId
    ? []
    : patch.extendedModelParams !== undefined
      ? parseAutomationModelParams(patch.extendedModelParams, "extendedModelParams")
      : current.extendedModelParams || [];
  const maxRunMinutes = patch.maxRunMinutes !== undefined ? normalizeMaxRunMinutes(patch.maxRunMinutes) : current.maxRunMinutes;
  const generatedGraph = defaultGraph({
    schedule,
    prompt,
    modeId,
    modelId: modelId || undefined,
    extendedModelId: extendedModelId || undefined,
    modelParams,
    extendedModelParams,
    maxRunMinutes,
  });
  const graph = patch.graph ? normalizeGraph(patch.graph, generatedGraph) : generatedGraph;
  const projectId = target.projectId || null;
  const chat = target.chat || createChat(`Automation · ${name}`, undefined, ownerId, undefined, { projectId: target.projectId });
  getDatabase().prepare(
    `UPDATE automations SET chat_id = ?, project_id = ?, name = ?, icon = ?, prompt = ?, mode_id = ?, model_id = ?, extended_model_id = ?,
       max_run_minutes = ?, graph_json = ?, model_params_json = ?, extended_model_params_json = ?, schedule_kind = ?, schedule_value = ?, timezone = ?, delete_after_completion = ?, next_run_at = ?,
       status = CASE WHEN status IN ('completed', 'error') THEN 'active' ELSE status END,
       last_error = NULL, updated_at = ? WHERE id = ? AND owner_id = ?`,
  ).run(
    chat.id,
    projectId,
    name,
    icon,
    prompt,
    modeId,
    modelId,
    extendedModelId,
    maxRunMinutes,
    JSON.stringify(graph),
    JSON.stringify(modelParams),
    JSON.stringify(extendedModelParams),
    storedSchedule.kind,
    storedSchedule.value,
    patch.timezone?.trim().slice(0, 80) || current.timezone,
    deleteAfterCompletion ? 1 : 0,
    nextRunAt,
    now,
    id,
    ownerId,
  );
  return getAutomation(id, ownerId);
}

export function setAutomationStatus(id: string, ownerId: string, status: "active" | "paused") {
  const current = getAutomation(id, ownerId, false);
  if (!current) return null;
  const nextRunAt = status === "active"
    ? current.nextRunAt || (current.schedule.kind === "once" ? current.schedule.at : nextRunFor(current.schedule))
    : current.nextRunAt;
  getDatabase().prepare(
    "UPDATE automations SET status = ?, next_run_at = ?, last_error = NULL, updated_at = ? WHERE id = ? AND owner_id = ?",
  ).run(status, nextRunAt ?? null, iso(), id, ownerId);
  return getAutomation(id, ownerId);
}

export function deleteAutomation(id: string, ownerId: string) {
  const runChats = transaction(() => {
    const current = getAutomation(id, ownerId, false);
    if (!current) return null;
    if (hasActiveRun(id)) throw new Error("Stop or wait for the active automation run before deleting it.");
    const chats = getDatabase().prepare(
      "SELECT chat_id as chatId FROM automation_runs WHERE automation_id = ?",
    ).all(id) as Array<{ chatId: string }>;
    const deleted = Boolean(getDatabase().prepare(
      "DELETE FROM automations WHERE id = ? AND owner_id = ?",
    ).run(id, ownerId).changes);
    return deleted ? chats : null;
  });
  if (!runChats) return false;
  // Run chats are auxiliary durable transcripts. Delete them after the automation
  // transaction so deleteChat() can use its own transaction safely.
  for (const row of runChats) {
    // A team run uses the selected agent's durable chat; never delete it.
    if (getChat(row.chatId, ownerId)?.automationId === id) deleteChat(row.chatId, ownerId);
  }
  return true;
}

export function claimDueAutomations(limit = 10) {
  return transaction(() => {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const staleIso = new Date(now - 15 * 60_000).toISOString();
    const rows = getDatabase().prepare(
      `SELECT a.*, c.data ->> '$.title' as chat_title
       FROM automations a
       LEFT JOIN chats c ON c.id = a.chat_id
       WHERE a.status = 'active' AND a.next_run_at IS NOT NULL AND a.next_run_at <= ?
         AND (a.claimed_at IS NULL OR a.claimed_at < ?)
         AND NOT EXISTS (
           SELECT 1 FROM automation_runs r
           WHERE r.automation_id = a.id AND r.status IN ('queued', 'running')
         )
       ORDER BY a.next_run_at ASC LIMIT ?`,
    ).all(nowIso, staleIso, limit) as AutomationRow[];
    const claimed: AutomationRow[] = [];
    for (const row of rows) {
      const result = getDatabase().prepare(
        `UPDATE automations SET claimed_at = ?, updated_at = ?
         WHERE id = ? AND status = 'active' AND (claimed_at IS NULL OR claimed_at < ?)`,
      ).run(nowIso, nowIso, row.id, staleIso);
      if (result.changes) claimed.push(row);
    }
    return claimed.map(rowToAutomation);
  });
}

function runTitle(name: string, createdAt: string) {
  const stamp = createdAt.slice(0, 16).replace("T", " ");
  return `${name} · ${stamp}`;
}

export function startAutomationRun(automation: Automation, trigger: AutomationRun["trigger"] = "scheduled") {
  const id = randomUUID();
  const now = iso();
  const target = resolveAutomationTarget(automation.ownerId, automation.chatId, automation.projectId, true);
  const sourceChat = target.chat;
  if (!sourceChat) throw new Error("Automation context chat is no longer available.");
  // Team identity and handoffs are bound to the agent chat. Ordinary runs stay isolated.
  const runChat = target.agent ? sourceChat : createChat(
    runTitle(automation.name, now),
    sourceChat.browserContext ? { ...sourceChat.browserContext } : undefined,
    automation.ownerId,
    automation.modelId ? { id: automation.modelId, params: automation.modelParams } : sourceChat.modelId ? { id: sourceChat.modelId, params: sourceChat.modelParams } : undefined,
    { projectId: target.projectId },
  );
  if (!target.agent) {
    runChat.automationId = automation.id;
    runChat.automationRunId = id;
    runChat.automationName = automation.name;
    runChat.keywords = ["automation", automation.name].filter(Boolean).slice(0, 8);
    saveChat(runChat);
  }
  const messageId = randomUUID();
  appendMessage(runChat.id, {
    id: messageId,
    role: "user",
    content: automation.prompt,
  }, automation.ownerId);
  getDatabase().prepare(
    `INSERT INTO automation_runs (id, automation_id, chat_id, context_chat_id, delete_after_schedule, trigger_type, status, created_at, manual)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
  ).run(id, automation.id, runChat.id, sourceChat.id,
    automation.deleteAfterCompletion && automation.schedule.kind === "once" ? automation.schedule.at : null,
    trigger, now, trigger === "manual" ? 1 : 0);
  return { id, chatId: runChat.id, messageId };
}

export function linkAutomationRunJob(runId: string, jobId: string) {
  getDatabase().prepare(
    "UPDATE automation_runs SET job_id = ?, status = 'running', started_at = ? WHERE id = ?",
  ).run(jobId, iso(), runId);
}

function automationExecutionContext(automation: Automation) {
  const source = getChat(automation.chatId, automation.ownerId);
  const sourceMessages = (source?.messages || [])
    .filter((message) => message.role === "user" || message.role === "assistant")
    .slice(-24)
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content.trim()}`)
    .filter((line) => !line.endsWith(": "));
  const recentRuns = listAutomationRuns(automation.id, automation.ownerId, 5)
    .filter((run) => run.status === "completed" && run.resultPreview)
    .reverse()
    .map((run) => `${run.completedAt || run.createdAt}: ${run.resultPreview}`);
  const parts = [
    sourceMessages.length ? `Source chat context (${source?.title || "context chat"}):\n${sourceMessages.join("\n\n")}` : "",
    recentRuns.length ? `Recent completed automation results:\n${recentRuns.join("\n")}` : "",
  ].filter(Boolean);
  const text = parts.join("\n\n");
  return text.length > 40_000 ? text.slice(-40_000) : text;
}

export function queueAutomationRun(automation: Automation, trigger: AutomationRun["trigger"] = "scheduled") {
  return transaction(() => {
    if (hasActiveRun(automation.id)) throw new Error("This automation already has an active run.");
    const target = resolveAutomationTarget(automation.ownerId, automation.chatId, automation.projectId, true);
    if (target.agent && getActiveJob(target.agent.chatId, automation.ownerId)) {
      const error = new Error("This agent already has an active run. Wait for it to finish.");
      error.name = "ActiveChatRun";
      throw error;
    }
    const defaults = getGlobalModelSettings(automation.ownerId);
    const modelId = automation.modelId || target.chat?.modelId || defaults.modelId;
    const modelParams = automation.modelId ? automation.modelParams : target.chat?.modelId ? target.chat.modelParams : defaults.modelParams;
    const run = startAutomationRun(automation, trigger);
    try {
      const job = enqueueJob({
        chatId: run.chatId,
        userId: automation.ownerId,
        message: automation.prompt,
        messageId: run.messageId,
        modeId: automation.modeId || "agent",
        ...(modelId ? { modelId } : {}),
        ...(automation.extendedModelId ? { extendedModelId: automation.extendedModelId } : {}),
        ...(modelParams?.length ? { modelParams } : {}),
        ...(automation.extendedModelParams?.length ? { extendedModelParams: automation.extendedModelParams } : {}),
        maxRuntimeMs: automation.maxRunMinutes * 60_000,
        automationId: automation.id,
        automationRunId: run.id,
        automationContext: automationExecutionContext(automation),
      });
      linkAutomationRunJob(run.id, job.id);
      return { run: { ...run, jobId: job.id }, job };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not enqueue automation run.";
      getDatabase().prepare(
        "UPDATE automation_runs SET status = 'error', completed_at = ?, error = ? WHERE id = ?",
      ).run(iso(), message.slice(0, 2_000), run.id);
      throw error;
    }
  });
}

export function runAutomationNow(id: string, ownerId: string) {
  const automation = getAutomation(id, ownerId, false);
  if (!automation) return null;
  if (hasActiveRun(id)) throw new Error("This automation already has an active run.");
  getDatabase().prepare(
    "UPDATE automations SET claimed_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
  ).run(iso(), iso(), id, ownerId);
  try {
    const queued = queueAutomationRun(automation, "manual");
    return { automation: getAutomation(id, ownerId), ...queued };
  } catch (error) {
    getDatabase().prepare(
      "UPDATE automations SET claimed_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ?",
    ).run(iso(), id, ownerId);
    throw error;
  }
}

export function failAutomationClaim(id: string, ownerId: string, error: string) {
  const current = getAutomation(id, ownerId, false);
  if (!current) return;
  const recurring = current.schedule.kind !== "once";
  getDatabase().prepare(
    `UPDATE automations SET status = ?, next_run_at = ?, last_error = ?, claimed_at = NULL, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  ).run(
    recurring ? "active" : "error",
    recurring ? nextRunFor(current.schedule) : null,
    error.slice(0, 2_000),
    iso(),
    id,
    ownerId,
  );
}

// A worker may exit after saving the terminal job but before finalizing its run.
export function reconcileTerminalAutomationRuns(onError: (jobId: string, error: unknown) => void) {
  const rows = getDatabase().prepare(
    `SELECT j.id FROM automation_runs r JOIN jobs j ON j.id = r.job_id
     WHERE r.status IN ('queued', 'running') AND j.status IN ('completed', 'cancelled', 'error', 'interrupted')`,
  ).all() as Array<{ id: string }>;
  for (const { id } of rows) {
    try {
      finalizeAutomationRunForJob(id);
    } catch (error) {
      onError(id, error);
    }
  }
}

export function finalizeAutomationRunForJob(jobId: string) {
  transaction(() => finalizeAutomationRunInTransaction(jobId));
}

function finalizeAutomationRunInTransaction(jobId: string) {
  const job = getJob(jobId);
  if (!job?.automationId || !job.automationRunId) return;
  if (!["completed", "cancelled", "error", "interrupted"].includes(job.status)) return;
  const row = getDatabase().prepare(
    `SELECT r.id, r.automation_id as automationId, r.chat_id as chatId, r.trigger_type as triggerType,
            r.context_chat_id as contextChatId, a.owner_id as ownerId, a.status as automationStatus, a.schedule_kind as scheduleKind,
            a.schedule_value as scheduleValue, a.next_run_at as nextRunAt,
            r.delete_after_schedule as deleteAfterSchedule
     FROM automation_runs r JOIN automations a ON a.id = r.automation_id
     WHERE r.id = ? AND r.job_id = ? AND r.status IN ('queued', 'running')`,
  ).get(job.automationRunId, jobId) as {
    id: string;
    automationId: string;
    chatId: string;
    triggerType: "scheduled" | "manual";
    contextChatId: string | null;
    deleteAfterSchedule: string | null;
    ownerId: string;
    automationStatus: AutomationStatus;
    scheduleKind: "once" | "interval";
    scheduleValue: string;
    nextRunAt: string | null;
  } | undefined;
  if (!row || row.ownerId !== job.userId || row.chatId !== job.chatId || row.automationId !== job.automationId) return;
  const completed = job.status === "completed";
  const runStatus = completed ? "completed" : job.status === "cancelled" ? "cancelled" : "error";
  const now = iso();
  const error = job.error?.slice(0, 2_000);
  const runChat = getChat(row.chatId, row.ownerId);
  // Use the completed job's own message, not a later response in the transcript.
  const finalAssistant = completed ? getDatabase().prepare(
    `SELECT json_extract(data, '$.messageId') AS messageId FROM run_events
     WHERE chat_id = ? AND job_id = ? AND user_id = ? AND event = 'assistantId' ORDER BY id DESC LIMIT 1`,
  ).get(row.chatId, jobId, row.ownerId) as { messageId: string } | undefined : undefined;
  let reply = finalAssistant ? runChat?.messages.find(message => message.id === finalAssistant.messageId) : undefined;
  if (!finalAssistant && completed && runChat?.automationRunId === row.id) {
    // Older isolated runs may not have assistantId events; use only the saved turn.
    const prompt = runChat.messages.findIndex(message => message.role === "user" && message.id === job.messageId);
    if (prompt >= 0) {
      const next = runChat.messages.findIndex((message, index) => index > prompt && message.role === "user");
      reply = runChat.messages.slice(prompt + 1, next < 0 ? undefined : next).findLast(message => message.role === "assistant");
    }
  }
  const result = completed && reply?.role === "assistant" && !reply.errorMessage
    ? reply.content.trim() || undefined : undefined;
  const preview = result?.replace(/\s+/g, " ").slice(0, 320);
  // Runs queued before context snapshots existed cannot safely infer a destination.
  // Agent runs already write their result directly to the target chat.
  const contextChat = row.contextChatId && row.chatId !== row.contextChatId
    ? getChat(row.contextChatId, row.ownerId) : null;
  const project = runChat?.projectId ? getProject(runChat.projectId, row.ownerId) : null;
  let resultStored = false;
  if (runChat?.ownerId === row.ownerId && runChat.automationRunId === row.id
    && contextChat?.ownerId === row.ownerId && !contextChat.incognito && !contextChat.archived
    && !contextChat.automationRunId && contextChat.projectId === runChat.projectId
    && (!runChat.projectId || (project && project.mode !== "agents"))
    && !getProjectAgentForChat(contextChat.id, row.ownerId)) {
    if (runChat.browserContext) {
      contextChat.browserContext = { ...runChat.browserContext, updatedAt: now };
      saveChat(contextChat);
    }
    if (result) {
      const published = appendIndexedMessageInTransaction(contextChat.id, {
        id: `automation-result-${row.id}`,
        role: "assistant",
        content: result,
      }, row.ownerId);
      if (!published) throw new Error("Could not persist the automation result.");
      resultStored = published.role === "assistant" && published.content === result;
    }
  } else if (completed && row.deleteAfterSchedule && row.contextChatId === row.chatId
    && runChat?.ownerId === row.ownerId && !runChat.incognito && !runChat.archived
    && !runChat.automationRunId && project?.mode === "agents") {
    const agent = getProjectAgentForChat(row.chatId, row.ownerId);
    if (agent && !agent.archivedAt && agent.projectId === project.id) {
      resultStored = Boolean(finalAssistant && result);
    }
  }
  getDatabase().prepare(
    "UPDATE automation_runs SET status = ?, completed_at = ?, error = ?, result_preview = ? WHERE id = ?",
  ).run(runStatus, now, error || null, preview || null, row.id);

  // Result and deletion commit together: a rollback leaves the run eligible for reconciliation.
  // Do not delete chats or jobs; worker lifecycle handlers still use their durable data.
  if (completed && resultStored && row.deleteAfterSchedule && row.contextChatId) {
    const deleted = getDatabase().prepare(
      `DELETE FROM automations
       WHERE id = ? AND owner_id = ? AND chat_id = ? AND status = 'active'
         AND schedule_kind = 'once' AND schedule_value = ? AND delete_after_completion = 1
         AND NOT EXISTS (SELECT 1 FROM automation_runs WHERE automation_id = ? AND status IN ('queued', 'running'))`,
    ).run(row.automationId, row.ownerId, row.contextChatId, row.deleteAfterSchedule, row.automationId);
    if (deleted.changes) return;
  }

  const storedSchedule = scheduleFromStorage(row.scheduleKind, row.scheduleValue);
  const recurring = storedSchedule.kind !== "once";
  let next: string | null = null;
  if (recurring) {
    if (row.triggerType === "manual" && row.nextRunAt && Date.parse(row.nextRunAt) > Date.now()) next = row.nextRunAt;
    else next = nextRunFor(storedSchedule);
  }
  const nextStatus: AutomationStatus = row.automationStatus === "paused"
    ? "paused"
    : recurring
      ? "active"
      : completed
        ? "completed"
        : "error";
  getDatabase().prepare(
    `UPDATE automations SET status = ?, next_run_at = ?, last_run_at = ?, last_error = ?,
       claimed_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ?`,
  ).run(
    nextStatus,
    next,
    now,
    error || null,
    now,
    row.automationId,
    row.ownerId,
  );
}
