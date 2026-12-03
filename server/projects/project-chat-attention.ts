import type { ActivityIndicator, ProjectActivityIndicators } from "@/features/chat/session/chat-activity";
import { getDatabase } from "@/server/db/sqlite";

const priorities = [null, "unread", "running", "error", "question"] as const satisfies readonly ActivityIndicator[];

/** One sidebar-only projection, independent of chat pagination and project selection. */
export function listProjectChatAttention(userId: string): ProjectActivityIndicators {
  if (!userId) return {};
  const rows = getDatabase().prepare(`
    SELECT p.id AS projectId, MAX(CASE
      WHEN c.run_status IN ('waiting_input', 'waiting_for_user')
        OR c.pending_question NOT IN ('', 'null') OR c.pending_approval NOT IN ('', 'null') THEN 4
      WHEN c.badge = 'red' OR (c.run_status IN ('error', 'failed') AND a.revision > a.read_revision) THEN 3
      WHEN c.run_status = 'running' THEN 2
      WHEN a.revision > a.read_revision THEN 1
      ELSE 0
    END) AS priority
    FROM chat_list c JOIN projects p ON p.id = c.project_id
    LEFT JOIN chat_activity a ON a.chat_id = c.id
    WHERE c.archived = 0 AND c.incognito = 0
      AND (c.automation_run_id IS NULL OR c.automation_run_id = '')
      AND (p.owner_id = ? OR EXISTS (
        SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?
      ))
    GROUP BY p.id HAVING priority > 0
  `).all(userId, userId) as { projectId: string; priority: 1 | 2 | 3 | 4 }[];
  return Object.fromEntries(rows.map(({ projectId, priority }) => [projectId, priorities[priority]]));
}
