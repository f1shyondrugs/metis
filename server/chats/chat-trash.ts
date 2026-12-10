import { randomUUID } from "node:crypto";
import { clearStoreCaches, deleteChat, getChat, getChatMetadata, saveChat } from "@/server/db/db-store";
import { METIS_SUBCHAT_JOB_SQL } from "@/server/db/subchat-provenance";
import { ownedSubchatParentSql } from "@/server/db/db-subchat-inbox";
import { projectRole } from "@/server/projects/project-access";
import { getDatabase, transaction } from "@/server/db/sqlite";
import type { Chat } from "@/server/db/types";

export type DeletedChat = { id: string; title: string; deletedAt: string };
type TrashRow = { id: string; owner_id: string; project_id: string | null; title: string; data: string; related_data: string; deleted_at: string };
// User artifacts survive a round trip. Executing jobs, approvals and queued work never resume.
const relatedTables = ["chat_user_settings", "tool_revert_snapshots", "session_snapshots", "chat_model_chains"] as const;
const accessSql = `((d.owner_id = ? AND (d.project_id IS NULL OR NOT EXISTS(SELECT 1 FROM projects p WHERE p.id=d.project_id)
  OR EXISTS(SELECT 1 FROM projects p WHERE p.id=d.project_id AND (p.owner_id=? OR EXISTS(SELECT 1 FROM project_members m WHERE m.project_id=p.id AND m.user_id=?)))))
  OR EXISTS(SELECT 1 FROM projects p WHERE p.id=d.project_id AND p.owner_id=?))`;

function rowForUser(id: string, userId: string) {
  return getDatabase().prepare(`SELECT d.* FROM deleted_chats d WHERE d.id=? AND ${accessSql}`)
    .get(id, userId, userId, userId, userId) as TrashRow | undefined;
}
export function listDeletedChats(userId: string): DeletedChat[] {
  return (getDatabase().prepare(`SELECT d.id,d.title,d.deleted_at FROM deleted_chats d WHERE json_extract(d.related_data,'$.trashRoot') IS NULL AND ${accessSql} ORDER BY d.deleted_at DESC,d.id`)
    .all(userId,userId,userId,userId) as Pick<TrashRow,"id"|"title"|"deleted_at">[])
    .map(row=>({id:row.id,title:row.title,deletedAt:row.deleted_at}));
}
// Snapshot membership before removing a single job: jobs are the source of parentage
// and are cascade-deleted with their chats. UNION also terminates malformed cycles.
export function trashChatTree(id: string, userId: string): string[] | null {
  return transaction(() => {
    const root = getChat(id, userId);
    if (!root || (root.ownerId !== userId && projectRole(root.projectId, userId) !== "owner")) return null;
    if (root.incognito) return deleteChat(id, userId) ? [id] : null;
    const db = getDatabase();
    const ids = db.prepare(`WITH RECURSIVE tree(id) AS (
      SELECT ? UNION SELECT e.child_id FROM tree JOIN metis_subchat_edges e ON e.parent_id=tree.id
    ) SELECT id FROM tree`).all(id).map(row => String(row.id));
    const chats = ids.map(key => getChatMetadata(key, userId));
    if (chats.some(chat => !chat)) return null; // Root authorizes its verified subtree, atomically.
    const timestamp = new Date().toISOString();
    const links = new Map(ids.map(key => {
      // Preserve only terminal linkage metadata, never a lease, pending task or executable payload.
      const edge = db.prepare("SELECT parent_id FROM metis_subchat_edges WHERE child_id=?").get(key);
      if (!edge) return [key, undefined] as const;
      const link = db.prepare(`SELECT j.id, j.status, j.updated_at, json_extract(j.data,'$.parentChatId') AS parentChatId,
        json_extract(j.data,'$.parentJobId') AS parentJobId, json_extract(j.data,'$.subagentDedupeId') AS subagentDedupeId
        FROM jobs j JOIN chat_list ON chat_list.id=j.chat_id WHERE j.chat_id=? AND j.user_id=?
        AND ${METIS_SUBCHAT_JOB_SQL} AND json_extract(j.data,'$.parentChatId')=${ownedSubchatParentSql}
        ORDER BY j.rowid LIMIT 1`).get(key, getChatMetadata(key)!.ownerId!);
      return [key, link || {id:randomUUID(),parentChatId:edge.parent_id,updated_at:new Date().toISOString(),status:"completed",subagentDedupeId:"restored-"+key}] as const;
    }));
    for (const key of ids) {
      const chat = getChat(key)!;
      const related: Record<string, unknown> = {};
      for (const table of relatedTables) related[table] = db.prepare(`SELECT * FROM ${table} WHERE chat_id=?`).all(key);
      if (key !== id) related.trashRoot = id;
      if (links.get(key)) related.delegation = links.get(key);
      db.prepare("INSERT INTO deleted_chats(id,owner_id,project_id,title,data,related_data,deleted_at) VALUES(?,?,?,?,?,?,?)")
        .run(key, chat.ownerId || userId, root.projectId || null, chat.title, JSON.stringify(chat), JSON.stringify(related), timestamp);
    }
    for (const key of ids) if (!deleteChat(key)) throw new Error("Could not move chat tree to Recently deleted.");
    return ids;
  });
}
export function moveChatToTrash(id: string, userId: string) {
  return trashChatTree(id, userId) !== null;
}

function trashGroup(id: string, userId: string) {
  const root = rowForUser(id, userId);
  if (!root || JSON.parse(root.related_data).trashRoot) return null;
  const children = getDatabase().prepare("SELECT * FROM deleted_chats WHERE json_extract(related_data,'$.trashRoot')=?").all(id) as TrashRow[];
  return [root, ...children];
}

function restoreRow(row: TrashRow) {
    const db = getDatabase(), id = row.id;
    if(db.prepare("SELECT 1 FROM chats WHERE id=?").get(id)) throw new Error("A chat with this ID already exists.");
    const chat=JSON.parse(row.data) as Chat;
    if (!JSON.parse(row.related_data).trashRoot) chat.archived=false;
    chat.runStatus="idle";
    delete chat.pendingQuestion; delete chat.pendingApproval; delete chat.queuedMessages;
    delete chat.queueMessage; delete chat.approvedPatterns;
    // Old public URLs/cookies must stay revoked after restoration.
    if(chat.share) chat.share={...chat.share,active:false,accessKey:randomUUID()};
    if(chat.projectId && !db.prepare("SELECT 1 FROM projects WHERE id=?").get(chat.projectId)) delete chat.projectId;
    db.prepare("DELETE FROM deleted_chats WHERE id=?").run(id);
    saveChat(chat);
    const related=JSON.parse(row.related_data) as Record<string,Record<string,string|number|null>[]>;
    for(const table of relatedTables) {
      const columns=(db.prepare(`PRAGMA table_info(${table})`).all() as {name:string}[]).map(c=>c.name);
      for(const record of related[table] || []) {
        if(record.chat_id!==id) continue;
        // A model chain or project member may have been removed while in the trash.
        if(table==="chat_model_chains" && !db.prepare("SELECT 1 FROM model_chains WHERE id=?").get(record.chain_id)) continue;
        if(record.user_id && !db.prepare("SELECT 1 FROM users WHERE id=?").get(record.user_id)) continue;
        if(record.owner_id && !db.prepare("SELECT 1 FROM users WHERE id=?").get(record.owner_id)) continue;
        db.prepare(`INSERT OR IGNORE INTO ${table}(${columns.join(",")}) VALUES(${columns.map(()=>"?").join(",")})`)
          .run(...columns.map(c=>record[c] ?? null));
      }
    }
}

export function restoreDeletedChat(id: string, userId: string): boolean {
  return transaction(() => {
    const group = trashGroup(id, userId);
    if (!group) return false;
    const ids = new Set(group.map(row => row.id)), db = getDatabase();
    const links = group.flatMap(row => {
      const link = JSON.parse(row.related_data).delegation;
      return link ? [{row, link}] : [];
    });
    if (links.some(({link}) => !ids.has(link.parentChatId) &&
      !getChatMetadata(link.parentChatId, userId))) return false;
    for (const row of group) restoreRow(row);
    for (const {row, link} of links) {
      // Only our transaction's verified snapshots may restore an edge after job retention.
      db.prepare("INSERT OR IGNORE INTO metis_subchat_edges(child_id,parent_id,creator_id) VALUES(?,?,?)").run(row.id,link.parentChatId,row.owner_id);
      const status = ["completed","error","interrupted","cancelled"].includes(link.status) ? link.status : "cancelled";
      const data = {id:link.id, chatId:row.id, userId:row.owner_id, parentChatId:link.parentChatId,
        parentJobId:link.parentJobId, subagentDedupeId:link.subagentDedupeId, subagentTitle:row.title,
        message:"", status, attempts:0, createdAt:link.updated_at, updatedAt:link.updated_at};
      db.prepare("INSERT INTO jobs(id,chat_id,user_id,data,status,updated_at) VALUES(?,?,?,?,?,?)")
        .run(link.id, row.id, row.owner_id, JSON.stringify(data), status, link.updated_at);
    }
    clearStoreCaches();
    return true;
  });
}

export function permanentlyDeleteChat(id: string, userId: string): boolean {
  return transaction(() => {
    const group = trashGroup(id, userId);
    if (!group) return false;
    for (const row of group) getDatabase().prepare("DELETE FROM deleted_chats WHERE id=?").run(row.id);
    return true;
  });
}
