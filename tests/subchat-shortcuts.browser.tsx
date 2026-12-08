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
function Fixture() {
 const [active,setActive]=useState("root");
 const ref=useRef<string|null>(active);
 const loadChat=async(id:string)=>{ref.current=id;setActive(id);return true;};
 const actions=new Proxy({loadChat,prefetchChat:async()=>{},queuedCountForChat:()=>0}, {get:(obj,key)=>Reflect.get(obj,key)??noop});
 const state={chatsLoaded:true,chats,unreadChatIds:[],activeChatId:active,documentVisible:true,sidebarProjects:[],projectChatAgents:{},runningChatIds:[],chatBarSubagents:[],childRunByChatId:{},childCursors:{}};
 useShellShortcuts(()=>({authed:true,activeChatIdRef:ref,chats,loadChat} as unknown as ReturnType<Parameters<typeof useShellShortcuts>[0]>),[active]);
 return <><output id="selection">{active}</output><SidebarChatTree {...{state,actions,refs:{activeChatIdRef:ref,draftProjectIdRef:ref}} as unknown as React.ComponentProps<typeof SidebarChatTree>}/></>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
