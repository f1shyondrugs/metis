import { getDatabase, transaction } from "@/server/db/sqlite";
import { updateChat } from "@/server/db/db-store";
import { rebuildChatPage, pageState, advanceChatContextRevision } from "@/server/chats/chat-page-store";
import { acknowledgeChatActivity } from "@/server/chats/chat-activity-server";
import { canAccessChat, chatForUser } from "@/server/projects/project-access";
import { recordChatSyncEvent } from "@/server/chats/chat-sync";
import type { Chat } from "@/server/db/store";
import { applyPinUpdate } from "@/server/notebooks/note-pins";
import { submitSerializedChat } from "@/server/chats/chat-submit";

type Task={request?:import("./chat-submit").ChatSubmitRequest;chatId:string;operation?:string;ownerId?:string;patch?:Parameters<typeof updateChat>[1];update?:import("../notebooks/note-pins").PinUpdate};
function acknowledge(task:Task) {
 const db=getDatabase();
 if(!canAccessChat(task.chatId,task.ownerId))return null;
 rebuildChatPage(db,task.chatId);
 return transaction(()=>{
  const state=pageState(db,task.chatId);
  if(!state?.metadata)return null;
  const metadata=JSON.parse(state.metadata) as Chat;
  if(metadata.incognito && metadata.expiresAt && Date.parse(metadata.expiresAt)<=Date.now())return null;
  const activity=acknowledgeChatActivity(task.chatId,task.patch!.readRevision!);
  if(task.patch!.badge===null && task.patch!.readRevision!>=activity.activityRevision){
   // Only badge metadata changes. SQLite patches the canonical JSON off-thread;
   // no full transcript is copied into JS or scanned for todos/activity.
   if(metadata.badge){
    db.prepare("UPDATE chats SET data=json_remove(data,'$.badge') WHERE id=?").run(task.chatId);
    db.prepare(`UPDATE chat_search_state SET ready_revision=ready_revision+1
      WHERE chat_id=? AND ready_revision=(SELECT revision-1 FROM chat_page_state WHERE chat_id=?)`).run(task.chatId,task.chatId);
    db.prepare("UPDATE chat_page_state SET metadata=json_remove(metadata,'$.badge'),ready_revision=revision WHERE chat_id=?").run(task.chatId);
    advanceChatContextRevision(db,task.chatId,state.revision,state.revision+1);
    delete metadata.badge;
   }
   db.prepare("UPDATE chat_list SET badge=NULL WHERE id=?").run(task.chatId);
  }
  recordChatSyncEvent({ownerId:metadata.ownerId,chatId:task.chatId,chatUpdatedAt:metadata.updatedAt});
  return chatForUser({...metadata,...activity,messages:[]},task.ownerId);
 });
}
export async function run(task:Task) {
 if(task.operation==="submit" && task.request){
  return submitSerializedChat(task.request);
 }
 if(task.operation==="notePins" && task.ownerId && task.update){
  return applyPinUpdate(task.ownerId,task.update);
 }
 if(task.operation==="patch" && task.patch){
  const keys=Object.keys(task.patch).filter(key=>task.patch![key as keyof typeof task.patch]!==undefined);
  if(task.patch.readRevision!==undefined && (task.patch.badge===null || task.patch.badge===undefined) && keys.every(key=>["readRevision","badge","touchUpdatedAt"].includes(key)))return acknowledge(task);
  // HTTP queue snapshots may be stale; only explicit DELETE/dispatch removes items.
  const chat=updateChat(task.chatId,{...task.patch,mergeQueuedMessages:true},task.ownerId,{metadataProjection:true});
  return chat?{...chat,messages:[]}:null;
 }
 rebuildChatPage(getDatabase(),task.chatId);
}
