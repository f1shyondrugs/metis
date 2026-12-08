import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SidebarChatTree } from "../features/app-shell/sidebar-chat-tree";
import { useShellShortcuts } from "../features/app-shell/use-shell-navigation-effects";

// Mount the real sidebar and global shortcut handler. Recent activity puts child-2
// before the parent and an unrelated root between the two sibling records.
const chats = [
  ["child-2","Child two","root"], ["root","Parent"], ["other","Other"],
  ["hidden","Hidden grandchild","child-1"], ["child-1","Child one","root"],
].map(([id,title,parentChatId])=>({id,title,parentChatId}));
const noop=()=>{};
window.fetch = async (input) => {
 const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
 return Response.json(path === "/api/projects" ? {projects:[]} : path === "/api/team-presets" ? {presets:[]} : {}, {status:["/api/projects","/api/team-presets"].includes(path)?200:404});
};
function Fixture() {
 const [active,setActive]=useState("root");
 const [view,setView]=useState("chat");
 const ref=useRef<string|null>(active);
 const context={activeChatId:view==="draft"?null:active, notesOpen:view==="notes", automationsOpen:view==="automations", calendarOpen:view==="calendar", projectHomeId:view==="project"?"demo":null, accountView:view==="settings"?"settings":null};
 const loadChat=async(id:string)=>{ref.current=id;setActive(id);setView("chat");return true;};
 const actions=new Proxy({loadChat,prefetchChat:async()=>{},queuedCountForChat:()=>0}, {get:(obj,key)=>Reflect.get(obj,key)??noop});
 const state={chatsLoaded:true,chats,unreadChatIds:[],...context,documentVisible:true,sidebarProjects:[],projectChatAgents:{},runningChatIds:[],chatBarSubagents:[],childRunByChatId:{},childCursors:{}};
 useShellShortcuts(()=>({authed:true,...context,chats} as unknown as ReturnType<Parameters<typeof useShellShortcuts>[0]>),[active,view]);
 return <><h1>Chat cycle shortcuts</h1><p>Click a chat, then press Ctrl/Cmd + Shift + ↑ or ↓. Switch views below to keep the last chat in the ref.</p>
 <nav aria-label="Fixture views">{["chat","notes","settings","calendar","project","automations","draft"].map(v=><button key={v} onClick={()=>setView(v)} aria-pressed={view===v}>{v}</button>)}</nav>
 <p>View: <output>{view}</output> · Selected: <output id="selection">{context.activeChatId??"none"}</output> · Last chat ref: <output>{ref.current}</output></p><SidebarChatTree {...{state,actions,refs:{activeChatIdRef:ref,draftProjectIdRef:ref}} as unknown as React.ComponentProps<typeof SidebarChatTree>}/></>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
