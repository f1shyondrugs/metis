import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {ComposerCommandPicker, composerCommands, commandResults} from "../features/chat/composer/composer-command-picker";
import {ChatGoalCommandDialog} from "../features/chat/composer/chat-goal-command-dialog";
import {consumeSlashTrigger,slashTrigger} from "../features/chat/composer/slash-commands";

const fixtureDraft="Keep @Specs /goal and send later.";
const model={id:"fixture",displayName:"Fixture model"};
function App(){
  const [draft,setDraft]=useState(fixtureDraft);
  const [open,setOpen]=useState(true),[editor,setEditor]=useState(false),[query,setQuery]=useState("goal");
  const [goal,setGoal]=useState(""),[attempts,setAttempts]=useState(0);
  const commands=composerCommands({modes:[],access:[],models:[model],selectedModel:model,modelParams:[],chains:[],favoriteModelIds:[],modelId:model.id,modelLabel:model.displayName,
    onModel(){},onChain(){},onModelParams(){},workspaceTabs:[],onWorkspace(){},canCreate:false,onCreate(){},
    onSettings(){},onAgentHub(){},onCalendar(){},onChatSearch(){},onFiles(){},onGoal:()=>setEditor(true)});
  return <main>
    <label>Draft<textarea aria-label="Message draft" value={draft} onChange={e=>setDraft(e.target.value)}/></label>
    <output>Current goal: {goal||"not set"}</output>
    <button onClick={()=>setOpen(true)}>Open slash menu</button>
    {open&&<ComposerCommandPicker query={query} rows={commandResults(commands,[],query)} index={0} onQuery={setQuery}
      onIndex={()=>{}} onKeyDown={()=>{}} onSelect={item=>{
        if(!("run" in item))return;
        const at=draft.indexOf("/goal")+5;
        const remaining=draft.includes("/goal") ? consumeSlashTrigger(draft,slashTrigger(draft,at)) : draft;
        if(remaining===null) return;
        setDraft(remaining);
        setOpen(false);
        item.run();
      }}/>}
    {editor&&<ChatGoalCommandDialog initialGoal={goal} onDismiss={()=>setEditor(false)} onApply={async value=>{
      setAttempts(i=>i+1);
      if(attempts===0)throw new Error("Synthetic save failure");
      setGoal(value);
      setEditor(false);
    }}/>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<App/>);
