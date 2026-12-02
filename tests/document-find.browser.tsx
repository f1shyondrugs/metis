import React, {useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {NotesBlockEditor} from "../shared/editor/block-editor";
import {isDocumentFindShortcut,requestDocumentFind} from "../shared/editor/document-find";

function Fixture() {
  const [tab,setTab]=useState("plan");
  useEffect(()=>{
    const listener=(event:KeyboardEvent)=>{
      if (!isDocumentFindShortcut(event)) return;
      const scope=document.querySelector("[data-active-document]");
      if (requestDocumentFind(scope,event.target instanceof Element?event.target:null)) event.preventDefault();
    };
    window.addEventListener("keydown",listener,true);
    return ()=>window.removeEventListener("keydown",listener,true);
  },[]);
  return <main style={{display:"grid",gridTemplateColumns:"180px minmax(0,1fr)",gap:24}}>
    <aside>
      <input aria-label="Search notebook tree" placeholder="Search notebook tree"/>
      <button onClick={()=>setTab("plan")}>Open plan</button>
      <button onClick={()=>setTab("issue")}>Open issue</button>
    </aside>
    {([["plan","Find fixture needle alpha.\n\nSecond **needle** in workspace approval."],["issue","Find fixture needle belongs to the current issue."]] as const).map(([id,content])=>
      <section key={id} hidden={tab!==id} data-active-document={tab===id?"":undefined}>
        <h1>{id==="plan"?"Plan content":"Issue description"}</h1>
        <NotesBlockEditor editorId={id} value={content} onChange={()=>{}} aria-label={id==="plan"?"Plan content":"Issue description"}/>
      </section>)}
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
