"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Shield} from "lucide-react";
import {Button} from "@/shared/ui/button";
import {Dialog,DialogContent,DialogTitle,DialogDescription} from "@/shared/ui/dialog";
import {OnboardingStage,OnboardingProgress} from "@/features/onboarding/onboarding-stage";
import {AppInstallOffer} from "@/features/onboarding/app-install-offer";
import {desktopBridge} from "@/features/devices/desktop-bridge";
import {onboardingStorageKey,parseOnboardingState,type ClientOnboardingState} from "@/features/devices/client-onboarding";
const sessionProgress=new Map<string,ClientOnboardingState>();
const done:ClientOnboardingState={version:1,phase:"done",tourIndex:0};

async function accountCompletion(userId:string,signal:AbortSignal,method:"GET"|"PUT"="GET"){
 const response=await fetch("/api/onboarding/completion",{
  method,cache:"no-store",headers:{"X-Metis-Onboarding-Account":encodeURIComponent(userId)},
  signal:AbortSignal.any([signal,AbortSignal.timeout(5000)]),
 });
 if(!response.ok)throw new Error("Account completion unavailable");
 const {completed}=await response.json();
 if(typeof completed!=="boolean"||(method==="PUT"&&!completed))throw new Error("Invalid completion response");
 return completed as boolean;
}
type ClientOnboardingProps = {
 userId:string;
 username:string;
 hasProvider:boolean;
 onPairDevice?:()=>void;
 replay?:boolean;
 onReplayClose?:()=>void;
};
export function ClientOnboarding({userId,username,hasProvider,onPairDevice,replay=false,onReplayClose}:ClientOnboardingProps){
 const [scope,setScope]=useState<{key:string;native:boolean;userId:string;signal:AbortSignal}|null>(null),[state,setState]=useState<ClientOnboardingState|null>(null);
 const [finishError,setFinishError]=useState(false),[finishing,setFinishing]=useState(false);
 const finishRequest=useRef<AbortSignal|null>(null);
 const [manualReplay,setManualReplay]=useState(false);
 const isReplay=replay||manualReplay;
 const [setupDevice,setSetupDevice]=useState(false);
 const [replayPhase,setReplayPhase]=useState<"welcome"|"app"|"device">("welcome");
 const [paused,setPaused]=useState(false),[storageUnavailable,setStorageUnavailable]=useState(false);
 const scene=useRef(state);scene.current=state;
 useEffect(()=>{
  const controller=new AbortController(),signal=controller.signal;
  setScope(null);setState(null);setPaused(false);setFinishing(false);setFinishError(false);
  setSetupDevice(false);setManualReplay(false);setReplayPhase("welcome");
  const bridge=desktopBridge();
  void (async()=>{
   let id=bridge?"desktop":"browser";
   try{const context=await bridge?.onboardingContext?.();if(context?.installationId)id="desktop:"+context.installationId;}catch{/* Old clients still have isolated local browser storage. */}
   if(signal.aborted)return;
   const key=onboardingStorageKey(userId,id);let saved:ClientOnboardingState;
   try{saved=parseOnboardingState(localStorage.getItem(key));setStorageUnavailable(false);}catch{saved=sessionProgress.get(key)||parseOnboardingState(null);setStorageUnavailable(true);}
   try{
    if(await accountCompletion(userId,signal))saved=done;
    // Only a completed browser record seeds an incomplete account. Keep it on
    // failure for another load; once the server acknowledges, GET prevents repeats.
    else if(!bridge&&saved.phase==="done"&&!signal.aborted)await accountCompletion(userId,signal,"PUT");
   }catch{/* Keep local progress if the server is unavailable; never infer completion. */}
   if(signal.aborted)return;
   // Another tab may have advanced while the account request was pending.
   if(saved.phase!=="done"){
    try{saved=parseOnboardingState(localStorage.getItem(key));}catch{/* Keep session fallback. */}
   }
   setScope({key,native:!!bridge,userId,signal});setState(saved);
  })();
  return ()=>controller.abort();
 },[userId]);
 const save=useCallback((next:ClientOnboardingState)=>{
  if(!scope||scope.userId!==userId||scope.signal.aborted)return;
  sessionProgress.set(scope.key,next);setState(next);
  try{localStorage.setItem(scope.key,JSON.stringify(next));}catch{setStorageUnavailable(true);}
 },[scope,userId]);
 useEffect(()=>{
  if(!scope)return;
  const open=()=>{if(isReplay)return;setPaused(false);if(scene.current?.phase==="done")setManualReplay(true);};
  const storage=(event:StorageEvent)=>{
   if(event.key===scope.key&&scene.current?.phase!=="done")setState(parseOnboardingState(event.newValue));
  };
  addEventListener("metis:onboarding-open",open);addEventListener("storage",storage);
  return ()=>{removeEventListener("metis:onboarding-open",open);removeEventListener("storage",storage);};
 },[scope,isReplay]);
 if(!scope||scope.userId!==userId||!state||(!isReplay&&(state.phase==="done"||paused)))return null;
 const native=scope.native;
 const phase=isReplay?replayPhase:state.phase;
 const steps=native?[{id:"welcome",label:"Welcome"},{id:"device",label:"This device"}]:[{id:"welcome",label:"Welcome"},{id:"app",label:"Get the app"}];
 const index=phase==="welcome"?0:1;
 const goTo=(next:"welcome"|"app"|"device")=>{
  setFinishError(false);
  if(isReplay)setReplayPhase(next);
  else save({...state,phase:next});
 };
 const closeReplay=()=>{setReplayPhase("welcome");setManualReplay(false);if(replay)onReplayClose?.();};
 const finish=async()=>{
  const {signal}=scope;
  if(signal.aborted||finishRequest.current===signal)return;
  finishRequest.current=signal;
  setFinishing(true);setFinishError(false);
  try{
   await accountCompletion(userId,signal,"PUT");
   if(!signal.aborted)save(done);
  }catch{
   if(!signal.aborted)setFinishError(true);
  }finally{
   if(finishRequest.current===signal)finishRequest.current=null;
   if(!signal.aborted)setFinishing(false);
  }
 };
 const advance=()=>{
  if(phase==="welcome")goTo(native?"device":"app");
  else if(isReplay)closeReplay();
  else if(native&&setupDevice&&onPairDevice){setSetupDevice(false);setPaused(true);onPairDevice();}
  else void finish();
 };
 return <Dialog open onOpenChange={open=>{if(!open){if(isReplay)closeReplay();else setPaused(true);}}}><DialogContent className="max-h-[100dvh] w-screen max-w-none gap-0 overflow-y-auto rounded-none border-0 p-0 sm:max-w-none data-open:animate-none data-closed:animate-none" showCloseButton={isReplay}>
  <DialogTitle className="sr-only">Getting started with Metis</DialogTitle><DialogDescription className="sr-only">A guide for this account on this browser or desktop. You can continue later.</DialogDescription>
  <OnboardingStage key={scope.key+(isReplay?":replay":"")} transitionKey={phase} eyebrow="" title={phase==="welcome"?"Welcome, "+username:phase==="device"?"Set up this desktop":"Get the app"} description={phase==="welcome"?"Your workspace. Your way.":phase==="device"?"Device access is optional. Chat works without it.":"Desktop Assistant, notifications and device access."}
   progress={<OnboardingProgress steps={steps} index={index}/>} footer={<>
    {index>0?<Button variant="ghost" disabled={!isReplay&&finishing} onClick={()=>goTo("welcome")}><ArrowLeft aria-hidden="true" className="size-4"/>Back</Button>:null}
    <Button disabled={!isReplay&&finishing} onClick={advance}>{index===0?"Continue":!isReplay&&finishing?"Saving…":"Finish"}<ArrowRight aria-hidden="true" className="size-4"/></Button>
   </>}>
    {!isReplay&&finishError?<p role="alert" className="mb-4 text-sm text-muted-foreground">Could not save completion. Select Finish to try again.</p>:null}
    {!isReplay&&storageUnavailable?<p role="status" className="mb-4 text-xs text-muted-foreground">Browser storage is unavailable. Unfinished progress is kept for this session only.</p>:null}
    {phase==="welcome"?<div>
     {!hasProvider?<p className="mt-6 text-sm text-muted-foreground">Add a provider in Settings to start chatting.</p>:null}
    </div>:phase==="device"&&native?<div className="grid gap-5"><Shield className="size-8" aria-hidden="true"/><p className="text-sm text-muted-foreground">Pair this device in Settings → Devices. Permissions stay under your control.</p>{!isReplay&&onPairDevice?<label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" checked={setupDevice} onChange={event=>setSetupDevice(event.target.checked)} className="size-4 accent-current"/>Set up computer access now</label>:null}</div>:<AppInstallOffer/>}
  </OnboardingStage>
 </DialogContent></Dialog>;
}
