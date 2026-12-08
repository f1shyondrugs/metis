import type {DatabaseSync} from "node:sqlite";
import {METIS_SUBCHAT_JOB_SQL} from "./subchat-provenance";

// Jobs prove provenance; the small durable edge outlives run log retention.
// Cross-owner links additionally need the *actual* parent job of the same actor.
const candidate=(j:string)=>`SELECT ${j}.chat_id,json_extract(${j}.data,'$.parentChatId'),${j}.user_id
 FROM chat_list c JOIN chat_list p ON p.id=json_extract(${j}.data,'$.parentChatId')
 WHERE c.id=${j}.chat_id AND c.owner_id=${j}.user_id AND c.project_id IS NULL
 AND c.id<>p.id AND c.incognito=0 AND p.incognito=0 AND coalesce(c.automation_run_id,'')='' AND coalesce(p.automation_run_id,'')=''
 AND (p.owner_id=c.owner_id OR EXISTS(SELECT 1 FROM jobs pj WHERE pj.id=json_extract(${j}.data,'$.parentJobId')
 AND pj.chat_id=p.id AND pj.user_id=${j}.user_id AND coalesce(json_extract(pj.data,'$.incognito'),0)=0))`;

export function ensureSubchatEdges(db:DatabaseSync){
 db.exec(`CREATE TABLE IF NOT EXISTS metis_subchat_edges(
   child_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
   parent_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
   creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   CHECK(child_id<>parent_id)
 );
 CREATE INDEX IF NOT EXISTS metis_subchat_by_parent ON metis_subchat_edges(parent_id,child_id);
 CREATE TRIGGER IF NOT EXISTS metis_subchat_origin AFTER INSERT ON jobs
 WHEN ${METIS_SUBCHAT_JOB_SQL.replaceAll("j.","NEW.")}
 BEGIN INSERT OR IGNORE INTO metis_subchat_edges(child_id,parent_id,creator_id) ${candidate("NEW")}; END;`);
 if(db.prepare("SELECT 1 FROM meta WHERE key='metis_subchat_edges_1'").get())return;
 db.exec("BEGIN IMMEDIATE");
 try{
   if(!db.prepare("SELECT 1 FROM meta WHERE key='metis_subchat_edges_1'").get()){
     db.exec(`INSERT OR IGNORE INTO metis_subchat_edges(child_id,parent_id,creator_id)
       SELECT j.chat_id,json_extract(j.data,'$.parentChatId'),j.user_id FROM jobs j
       WHERE ${METIS_SUBCHAT_JOB_SQL} AND EXISTS(${candidate("j")}) ORDER BY j.rowid;
       INSERT INTO meta(key,value) VALUES ('metis_subchat_edges_1','1');`);
   }
   db.exec("COMMIT");
 }catch(e){db.exec("ROLLBACK");throw e;}
}

type Row={id:string;owner:string;project:string|null;parent:string|null;hidden:number;legacy:number};
export function subchatPath(db:DatabaseSync,id:string):Row[]{
 const read=db.prepare(`SELECT c.id,c.owner_id AS owner,c.project_id AS project,e.parent_id AS parent,
   (c.incognito OR coalesce(c.automation_run_id,'')<>'' OR EXISTS(SELECT 1 FROM deleted_chats d WHERE d.id=c.id)) AS hidden,
   CASE WHEN e.child_id IS NULL THEN EXISTS(SELECT 1 FROM jobs j WHERE j.chat_id=c.id AND j.user_id=c.owner_id AND ${METIS_SUBCHAT_JOB_SQL}) ELSE 0 END AS legacy
   FROM chat_list c LEFT JOIN metis_subchat_edges e ON e.child_id=c.id AND e.creator_id=c.owner_id WHERE c.id=?`);
 const seen=new Set<string>(),path:Row[]=[];
 while(id && !seen.has(id) && seen.size<64){
   seen.add(id);const row=read.get(id) as Row|undefined;
   if(!row||row.hidden||row.legacy||row.parent&&row.project)return [];
   path.push(row);
   if(!row.parent)return path.reverse();
   id=row.parent;
 }
 return [];
}
export function inheritedProject(db:DatabaseSync,id:string){
 if(!db.prepare("SELECT 1 FROM metis_subchat_edges WHERE child_id=?").get(id))return undefined;
 const path=subchatPath(db,id);
 return path.length>1 ? path[0].project || undefined : undefined;
}
