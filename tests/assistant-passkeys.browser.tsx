import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {SignInScreen} from "../features/auth/sign-in-screen";
import {PasskeySettings} from "../features/settings/sections/passkey-settings";
import {AssistantConversationPanel} from "../features/devices/assistant-conversation-panel";
import {ClientOnboarding} from "../features/devices/client-onboarding-view";
import {AppearanceProvider} from "../shared/ui/appearance-provider";
import "../shared/domain/devices/desktop-assistant.css";
const view=new URLSearchParams(location.search).get("view")||"login";
function App(){
 const [size,setSize]=useState({width:360,height:360}),[text,setText]=useState("A short answer."),[message,setMessage]=useState(1);
 Object.assign(window,{fixture:{long:()=>setText(("A longer response with useful detail. ").repeat(70)),short:()=>{setMessage(i=>i+1);setText("Short new reply.");}}});
 if(view==="login")return <SignInScreen onSignedIn={()=>{document.body.dataset.signedIn="true";}}/>;
 if(view==="settings")return <div style={{maxWidth:560,margin:"40px auto",padding:20}}><PasskeySettings/></div>;
 if(view==="panel")return <main className="desktop-assistant"><AssistantConversationPanel size={size} messageKey={String(message)} onChange={s=>setSize(s)} onMenuOpen={()=>{}} actions={null}><div className="assistant-messages"><div className="assistant-message assistant-message-assistant"><p>{text}</p></div></div></AssistantConversationPanel><div className="assistant-compose"><section className="assistant-input assistant-surface" style={{height:80}}>Synthetic composer</section></div></main>;
 return <ClientOnboarding userId="fixture" username="Fixture" hasProvider/>;
}
document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")!).render(<AppearanceProvider><App/></AppearanceProvider>);
