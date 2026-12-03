import { randomUUID } from "node:crypto";
import { MAX_AGENT_RULE_CHARS, MAX_AGENT_RULES } from "@/server/agents/agent-rules";
import type { AgentJob } from "@/server/chats/jobs";
import { projectRole } from "@/server/projects/project-access";
import { getDatabase, transaction } from "@/server/db/sqlite";
import {
  MAX_PROJECT_RULE_LENGTH,
  PROJECT_RULE_KINDS,
  type ProjectRule,
  type ProjectRuleKind,
  type ProjectRuleList,
} from "@/shared/contracts/project-rule-types";

const MAX_STORED_RULES = 500;

type RuleRow = Omit<ProjectRule, "archived"> & { archived: number };
const RULE_COLUMNS = "id, kind, content, archived, version, last_changed_by AS lastChangedBy, updated_at AS updatedAt";

export class ProjectRuleError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function toRule(row: RuleRow): ProjectRule {
  return { ...row, archived: row.archived === 1 };
}

function readRules(projectId: string, includeArchived: boolean): ProjectRule[] {
  return (getDatabase().prepare(`SELECT ${RULE_COLUMNS} FROM project_agent_rules
    WHERE project_id = ? AND (? OR archived = 0)
    ORDER BY archived, created_at, id`).all(projectId, Number(includeArchived)) as RuleRow[]).map(toRule);
}

export function readProjectRules(projectId: string, userId: string, includeArchived = false): ProjectRuleList | null {
  const role = projectRole(projectId, userId);
  if (!role) return null;
  const rules = readRules(projectId, includeArchived);
  return projectRole(projectId, userId) === role ? { projectId, canEdit: role === "owner", rules } : null;
}

export function listProjectRules(projectId: string, userId: string, includeArchived = false): ProjectRuleList {
  const result = readProjectRules(projectId, userId, includeArchived);
  if (!result) throw new ProjectRuleError(404, "Project not found.");
  return result;
}

export function projectRuleWritesFromRun(job: AgentJob): boolean {
  return !job.automationId && !job.parentJobId && !job.projectHandoffId && !job.subagentFollowUp && !job.providerAcceptance;
}

function validKind(value: unknown): ProjectRuleKind {
  if (typeof value !== "string" || !PROJECT_RULE_KINDS.includes(value as ProjectRuleKind)) {
    throw new ProjectRuleError(400, "Kind must be rule or decision.");
  }
  return value as ProjectRuleKind;
}

function validContent(value: unknown): string {
  const content = typeof value === "string" ? value.trim() : "";
  if (!content || content.length > MAX_PROJECT_RULE_LENGTH) {
    throw new ProjectRuleError(400, `Enter between 1 and ${MAX_PROJECT_RULE_LENGTH} characters.`);
  }
  return content;
}

export function projectRuleBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProjectRuleError(400, "Expected a JSON object.");
  }
  return value as Record<string, unknown>;
}

export function saveProjectRule(
  projectId: string,
  userId: string,
  actor: ProjectRule["lastChangedBy"],
  operation: "add" | "edit",
  body: Record<string, unknown>,
): { rule: ProjectRule; changed: boolean } {
  return transaction(() => {
    const role = projectRole(projectId, userId);
    if (!role) throw new ProjectRuleError(404, "Project not found.");
    if (role !== "owner") throw new ProjectRuleError(403, "Only the project owner can change project rules.");
    const db = getDatabase();
    let current: ProjectRule | undefined;

    if (operation === "edit") {
      if (typeof body.id !== "string" || !body.id || typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < 1) {
        throw new ProjectRuleError(400, "A rule ID and its current version are required.");
      }
      const row = db.prepare(`SELECT ${RULE_COLUMNS} FROM project_agent_rules WHERE project_id = ? AND id = ?`)
        .get(projectId, body.id) as RuleRow | undefined;
      if (!row) throw new ProjectRuleError(404, "Rule not found.");
      current = toRule(row);
      if (current.version !== body.version) {
        throw new ProjectRuleError(409, "This rule changed. Reload the latest version before saving.");
      }
      if (body.kind === undefined && body.content === undefined && body.archived === undefined) {
        throw new ProjectRuleError(400, "Provide a change to the rule.");
      }
    } else if (body.id !== undefined || body.version !== undefined) {
      throw new ProjectRuleError(400, "To change a rule, use its ID and current version.");
    }

    if (body.archived !== undefined && (operation !== "edit" || typeof body.archived !== "boolean")) {
      throw new ProjectRuleError(400, "Only an existing rule can be archived or restored.");
    }

    const kind = body.kind === undefined && current ? current.kind : validKind(body.kind);
    const content = body.content === undefined && current ? current.content : validContent(body.content);
    const archived = typeof body.archived === "boolean" ? body.archived : current?.archived ?? false;
    if (current && current.kind === kind && current.content === content && current.archived === archived) {
      return { rule: current, changed: false };
    }

    if (!archived) {
      const active = readRules(projectId, false).filter(rule => rule.id !== current?.id);
      const duplicate = active.find(rule => rule.kind === kind && rule.content === content);
      if (duplicate) {
        if (!current) return { rule: duplicate, changed: false };
        throw new ProjectRuleError(409, "An identical rule or decision is already active.");
      }
      if (active.length >= MAX_AGENT_RULES || active.reduce((sum, rule) => sum + rule.content.length, content.length) > MAX_AGENT_RULE_CHARS) {
        throw new ProjectRuleError(409, `Keep up to ${MAX_AGENT_RULES} active entries with at most ${MAX_AGENT_RULE_CHARS.toLocaleString("en")} characters in total.`);
      }
    }

    const updatedAt = new Date().toISOString();
    if (current) {
      const version = current.version + 1;
      db.prepare(`UPDATE project_agent_rules SET kind=?, content=?, archived=?, version=?, last_changed_by=?, updated_at=?
        WHERE project_id=? AND id=?`).run(kind, content, Number(archived), version, actor, updatedAt, projectId, current.id);
      return { rule: { ...current, kind, content, archived, version, lastChangedBy: actor, updatedAt }, changed: true };
    }

    const { count } = db.prepare("SELECT COUNT(*) AS count FROM project_agent_rules WHERE project_id = ?")
      .get(projectId) as { count: number };
    if (count >= MAX_STORED_RULES) throw new ProjectRuleError(409, `This project has reached its limit of ${MAX_STORED_RULES} rules, including archived entries.`);
    const id = randomUUID();
    db.prepare(`INSERT INTO project_agent_rules (id, project_id, kind, content, last_changed_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, projectId, kind, content, actor, updatedAt, updatedAt);
    return { rule: { id, kind, content, archived: false, version: 1, lastChangedBy: actor, updatedAt }, changed: true };
  });
}
