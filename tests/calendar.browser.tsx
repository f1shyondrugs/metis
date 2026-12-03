import React from "react";import {createRoot} from "react-dom/client";
import {CalendarPanel} from "../features/calendar/calendar-panel";
import {DateTime} from "luxon";
import {calendarTimeZoneKey} from "../shared/contracts/calendar/time-zone";
import {CalendarFilter} from "../features/calendar/calendar-filter";
import type {CalendarGroup} from "../shared/contracts/calendar/types";
import {applyAppearanceTheme,createDefaultAppearanceState,getSelectedTheme} from "../shared/ui/appearance-storage";
const results:string[]=[];const wait=(ms=180)=>new Promise(r=>setTimeout(r,ms));const check=(ok:unknown,label:string)=>results.push((ok?"PASS ":"FAIL ")+label);
applyAppearanceTheme(document.documentElement,getSelectedTheme(createDefaultAppearanceState()),"midnight");
const nativeFetch=fetch.bind(window);let failSave=false,dropSave=false;
const zoneSaves:Array<{timeZone:string;start:string;end:string}>=[];
window.fetch=async(input,init)=>{
 if(String(input)==="/api/calendar"&&init?.method==="POST"){const body=JSON.parse(String(init.body));if(body.action==="save")zoneSaves.push(body.event);}
 if(String(input)==="/api/calendar"&&init?.method==="POST"&&String(init.body).includes('"action":"save"')&&failSave){failSave=false;return Response.json({error:"Synthetic save failure"},{status:503});}
 const r=await nativeFetch(input,init);
 if(String(input)==="/api/calendar"&&init?.method==="POST"&&String(init.body).includes('"action":"save"')&&dropSave){dropSave=false;throw Error("Synthetic lost reply");}
 return r;
};
const panelRoot=createRoot(document.getElementById("root")!);
const renderPanel=(owner="calendar-preview-a")=>panelRoot.render(<main style={{height:"100dvh"}} className="flex min-w-0 bg-background text-foreground"><CalendarPanel key={owner} userId={owner}/></main>);
renderPanel();
const button=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>("button")].find(e=>e.textContent?.trim()===label||e.getAttribute("aria-label")===label);
async function press(e:HTMLElement|undefined|null){if(!e)throw Error("Missing control");if(e.getAttribute("aria-haspopup")==="menu"){e.focus();e.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));}else e.click();await wait();}
function fill(e:HTMLInputElement|HTMLTextAreaElement,value:string){const p=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,"value")!.set!.call(e,value);e.dispatchEvent(new Event("input",{bubbles:true}));}
async function until(predicate:()=>boolean){for(let i=0;i<100&&!predicate();i++)await wait(50);if(!predicate())throw Error("Timed out waiting for UI");}
async function testCompactFilter(){
 const host=document.createElement("div");host.style.cssText="position:fixed;inset:0;z-index:100;background:var(--background);padding:16px";document.body.append(host);
 const root=createRoot(host);
 const groups=["Metis","Arbeit","Ferien","Privat","Skibidi","Erinnerungen","Klassenarbeiten"].map((name,i)=>({id:"filter-"+i,name,color:"#6387cc",readOnly:i===6} as CalendarGroup));
 let setWidth:(n:number)=>void=()=>{},setGroups:(c:CalendarGroup[])=>void=()=>{};
 function Harness(){
  const [width,widthState]=React.useState(190),[calendars,groupState]=React.useState(groups),[hidden,setHidden]=React.useState<string[]>([]);
  setWidth=widthState;setGroups=groupState;
  return <div style={{width,maxWidth:"100%"}}><CalendarFilter calendars={calendars} hidden={hidden} onToggle={(id,on)=>setHidden(v=>on?v.filter(x=>x!==id):[...v,id])}/></div>;
 }
 root.render(<Harness/>);
 const trigger=()=>host.querySelector<HTMLButtonElement>('[aria-label="Choose calendars"]');
 await until(()=>!!host.querySelector('[data-calendar-filter="dropdown"]'));
 check(!!trigger(),"overflow calendars collapse into a dropdown");
 check(host.getBoundingClientRect().width<=innerWidth,"compact filter fits viewport");
 await press(trigger());
 await until(()=>document.querySelectorAll('[role="menuitemcheckbox"]').length===7);
 check(document.querySelectorAll('[role="menuitemcheckbox"]').length===7,"dropdown includes every calendar");
 check(document.body.textContent?.includes("Read only"),"read-only calendar remains identified");
 const item=document.querySelector<HTMLElement>('[role="menuitemcheckbox"]')!;
 await until(()=>item.getBoundingClientRect().height>=43.99);
 check(item.getBoundingClientRect().height>=43.99,"dropdown rows have touch targets");
 await press(item);
 check(document.querySelector('[role="menuitemcheckbox"]')?.getAttribute("aria-checked")==="false","calendar visibility toggles");
 check(!!document.querySelector('[role="menu"]'),"dropdown stays open for multiple selections");
 document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));await wait();
 check(!document.querySelector('[role="menu"]'),"Escape closes calendar dropdown");
 check(document.activeElement===trigger(),"focus returns to calendar trigger");
 setGroups([groups[0]]);setWidth(300);
 await until(()=>!!host.querySelector('[data-calendar-filter="inline"]'));
 check(host.querySelector<HTMLInputElement>('input:not([disabled])')?.checked===false,"visibility survives switching to inline");
 setGroups(groups);
 await until(()=>!!host.querySelector('[data-calendar-filter="dropdown"]'));
 setWidth(1600);
 await wait();
 if(innerWidth>=1200){check(!!host.querySelector('[data-calendar-filter="inline"]'),"widening restores a single inline row");}
 else check(!!host.querySelector('[data-calendar-filter="dropdown"]'),"available width, not device count, controls collapse");
 root.unmount();host.remove();
 const frame=document.createElement("iframe");frame.src="/sidebar";frame.style.cssText="position:fixed;left:0;top:0;width:260px;height:180px";document.body.append(frame);
 await until(()=>frame.contentDocument?.querySelectorAll("button").length===3);
 const buttons=[...frame.contentDocument!.querySelectorAll("button")],rects=buttons.map(b=>b.getBoundingClientRect());
 check(rects.every(r=>r.height===rects[0].height),"real sidebar buttons have identical heights");
 check(Math.abs((rects[1].top-rects[0].bottom)-(rects[2].top-rects[1].bottom))<1,"real sidebar vertical gaps are uniform");
 const icons=buttons.map(b=>b.querySelector("svg")!.getBoundingClientRect()),labels=buttons.map(b=>b.querySelector("span")!.getBoundingClientRect());
 check(icons.every(r=>r.left===icons[0].left),"sidebar icons share the same left edge");
 check(labels.every(r=>r.left===labels[0].left),"sidebar labels share the same left edge");
 const styles=buttons.map(b=>frame.contentWindow!.getComputedStyle(b));
 check(styles.every(s=>s.marginLeft==="0px"&&s.marginRight==="0px"&&s.paddingLeft===styles[0].paddingLeft),"sidebar items have zero margins and identical left padding");
 check(!!buttons[1].querySelector(".lucide-calendar-days")&&!!buttons[2].querySelector(".lucide-calendar-clock"),"Calendar has its own day-grid icon, distinct from Automations");
 frame.src="/sidebar?active=calendar";
 await until(()=>frame.contentDocument?.querySelectorAll("button").length===3&&new URL(frame.contentWindow!.location.href).searchParams.get("active")==="calendar");
 const activeButtons=[...frame.contentDocument!.querySelectorAll("button")];
 check(activeButtons.every(b=>b.querySelector("svg")!.getBoundingClientRect().left===icons[0].left&&b.querySelector("span")!.getBoundingClientRect().left===labels[0].left),"active Calendar preserves icon and label alignment");
 frame.remove();
}
async function testTimeZones(){
 const zone=()=>document.querySelector<HTMLSelectElement>('select[name="calendarTimeZone"]')!;
 const eventZone=()=>document.querySelector<HTMLSelectElement>('select[name="timeZone"]')!;
 const localFields=()=>[...document.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')];
 const choose=async(element:HTMLSelectElement,value:string)=>{element.value=value;element.dispatchEvent(new Event("change",{bubbles:true}));await wait(300);};
 await until(()=>!!zone()&&!zone().disabled&&!!button("New event")&&!button("New event")!.disabled);
 const device=Intl.DateTimeFormat().resolvedOptions().timeZone;
 await choose(zone(),"device");
 check(zone().selectedOptions[0].textContent?.includes(device),"view defaults to this device's time zone, not the server");
 await press(button("New event"));check(eventZone().value===device,"new event defaults to device time zone");
 await press(button("Close"));
 const initialSaves=zoneSaves.length;
 await choose(zone(),"Asia/Tokyo");
 await until(()=>[...document.querySelectorAll(".fc-event")].some(e=>e.textContent?.includes("Design review")&&e.textContent.includes("19:00")));
 check(true,"named-zone calendar rendering converts 10:00 UTC to 19:00 Tokyo");
 check(zoneSaves.length===initialSaves,"changing display zone never saves or moves events");
 await press(button("New event"));check(eventZone().value==="Asia/Tokyo","explicit display zone is used for new drafts");await press(button("Close"));
 renderPanel("calendar-preview-b");await until(()=>!!zone()&&!zone().disabled&&zone().value==="device");
 check(true,"another account does not inherit the previous account's override");
 renderPanel();await until(()=>!!zone()&&!zone().disabled&&zone().value==="Asia/Tokyo");
 check(true,"per-account device preference survives remount");
 await until(()=>[...document.querySelectorAll(".fc-event")].some(e=>e.textContent?.includes("Design review")));
 await press([...document.querySelectorAll<HTMLElement>(".fc-event")].find(e=>e.textContent?.includes("Design review")));
 await until(()=>!!eventZone());check(eventZone().value==="UTC","opening an existing event retains its saved zone");await press(button("Close"));
 await choose(zone(),"Europe/Berlin");await press(button("New event"));
 fill(document.querySelector<HTMLInputElement>('input[name="title"]')!,"Timezone DST browser regression");
 fill(localFields()[0],"2026-03-29T01:30");fill(localFields()[1],"2026-03-29T03:30");
 await choose(eventZone(),"America/New_York");
 check(localFields()[0].value==="2026-03-28T20:30"&&localFields()[1].value==="2026-03-28T21:30","event zone conversion preserves both instants across DST and the date boundary");
 await press(button("Save event"));await until(()=>!document.querySelector('[role="dialog"]'));
 const saved=zoneSaves.at(-1)!;
 check(saved.timeZone==="America/New_York"&&DateTime.fromISO(saved.start).toUTC().toISO()==="2026-03-29T00:30:00.000Z","saved payload includes selected IANA zone and correct explicit offset");
 const data=await(await nativeFetch("/api/calendar?start=2026-03-28T00:00:00Z&end=2026-03-30T00:00:00Z")).json();
 const created=data.events.find((e:{title:string})=>e.title==="Timezone DST browser regression");
 check(created?.timeZone==="America/New_York"&&created.start==="2026-03-29T00:30:00.000Z","real API round-trips the selected zone without changing the instant");
 if(created)await nativeFetch("/api/calendar",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"delete",id:created.eventId,version:created.version})});
 const originalSet=Storage.prototype.setItem;
 Storage.prototype.setItem=function(){throw Error("Synthetic blocked preference storage");};
 try{
  await choose(zone(),"UTC");
  check(zone().value==="UTC"&&document.body.textContent?.includes("session only"),"blocked storage keeps a usable session override with an honest status");
 }finally{Storage.prototype.setItem=originalSet;}
 await choose(zone(),"device");
 check(localStorage.getItem(calendarTimeZoneKey("calendar-preview-a"))==="device","automatic mode stores device intent rather than a resolved fixed zone");
 check(document.body.scrollWidth<=innerWidth,"zone controls fit the viewport");
}
async function testDateBoundaries(){
 await press(button("New event"));
 fill(document.querySelector<HTMLInputElement>('input[name="title"]')!,"All-day boundary browser regression");
 const toggle=document.querySelector<HTMLInputElement>('#calendar-event-form input[type="checkbox"]')!;
 await press(toggle);
 const fields=()=>[...document.querySelectorAll<HTMLInputElement>('input[type="date"]')];
 const start=fields()[0].value,end=fields()[1].value;
 check(end>start,"switching a same-day timed draft to all day automatically advances end");
 check(fields()[1].min===end,"all-day end picker disallows the start date and earlier dates");
 fill(fields()[1],start);await wait();
 check(fields()[1].value===end,"manually entering the same all-day end date is corrected before save");
 fill(fields()[1],"2026-01-01");await wait();
 check(fields()[1].value>fields()[0].value,"earlier all-day end dates cannot remain selected");
 fill(fields()[0],"2028-02-28");await wait();
 check(fields()[1].value==="2028-02-29"&&fields()[1].min==="2028-02-29","moving start beyond end uses the next real date including leap days");
 fill(fields()[1],"2028-03-02");await wait();
 check(fields()[1].value==="2028-03-02","valid multi-day all-day ranges are preserved");
 await press(button("Save event"));await until(()=>!document.querySelector('[role="dialog"]'));
 const saved=zoneSaves.at(-1)!;
 const cleanup=async(start:string,end:string,title:string)=>{const data=await(await nativeFetch("/api/calendar?"+new URLSearchParams({start,end}))).json();for(const e of data.events.filter((e:{title:string})=>e.title===title))await nativeFetch("/api/calendar",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"delete",id:e.eventId,version:e.version})});};
 await cleanup("2028-02-27T00:00:00Z","2028-03-03T00:00:00Z","All-day boundary browser regression");
 check(saved.start==="2028-02-28"&&saved.end==="2028-03-02","all-day save uses exclusive plain dates without offsets");
 await press(button("New event"));
 fill(document.querySelector<HTMLInputElement>('input[name="title"]')!,"Updated timezone browser regression");
 const zone=document.querySelector<HTMLSelectElement>('select[name="timeZone"]')!;
 zone.value="Asia/Almaty";zone.dispatchEvent(new Event("change",{bubbles:true}));await wait();
 check(zone.value==="Asia/Almaty","previously stale timezone can be selected");
 await press(button("Save event"));await until(()=>!document.querySelector('[role="dialog"]'));
 check(zoneSaves.at(-1)?.timeZone==="Asia/Almaty","updated timezone saves successfully through the canonical API");
 await cleanup(DateTime.now().minus({days:1}).toISO()!,DateTime.now().plus({days:2}).toISO()!,"Updated timezone browser regression");
}
async function run(){
 await testTimeZones();
 await testDateBoundaries();
 await testCompactFilter();
 await until(()=>!!document.querySelector(".fc-dayGridMonth-view")&&!!button("New event")&&!document.body.textContent?.includes("Loading calendar"));
 check(document.querySelectorAll(".fc-col-header-cell").length===7,"month view has seven day columns");
 check(!!document.querySelector('[aria-label="Calendar"]'),"named calendar region");
 check(document.body.scrollWidth<=innerWidth,"no viewport horizontal overflow");
 await press(button("Week"));check(!!document.querySelector(".fc-timeGridWeek-view"),"week view");
 check(document.querySelector(".fc-timeGridWeek-view")!.getBoundingClientRect().width>=600,"week remains readable in a bounded scroller");
 check(document.body.scrollWidth<=innerWidth,"week does not overflow viewport");
 await press(button("Today"));await press(button("Month"));
 const heading=document.querySelector('h2')?.textContent;await press(button("Next period"));check(document.querySelector("h2")?.textContent!==heading,"next month navigation");await press(button("Previous period"));
 await press(button("New event"));check(!!document.querySelector('[role="dialog"]'),"event editor opens");
 fill(document.querySelector<HTMLInputElement>('input[name="title"]')!,"Browser calendar event");
 failSave=true;await press(button("Save event"));check(!!document.querySelector('[role="dialog"]')&&document.body.textContent?.includes("Synthetic save failure"),"failed save keeps draft and dialog");
 dropSave=true;await press(button("Save event"));await until(()=>!!document.querySelector('[role="alert"]'));check(!!document.querySelector('[role="dialog"]'),"lost reply retains draft");
 await press(button("Save event"));await until(()=>!document.querySelector('[role="dialog"]'));
 check([...document.querySelectorAll(".fc-event-title")].some(e=>e.textContent==="Browser calendar event"),"saved event appears");
 const d=new Date(),start=new Date(d.getFullYear(),d.getMonth(),1).toISOString(),end=new Date(d.getFullYear(),d.getMonth()+1,1).toISOString();
 const snapshot=await(await nativeFetch("/api/calendar?"+new URLSearchParams({start,end}))).json();
 const created=snapshot.events.filter((e:{title:string})=>e.title==="Browser calendar event");check(created.length===1,"lost-reply retry creates exactly one event");
 const el=[...document.querySelectorAll<HTMLElement>(".fc-event")].find(e=>e.textContent?.includes("Browser calendar event"));await press(el);
 await until(()=>!!document.querySelector('input[name="title"]'));
 fill(document.querySelector<HTMLInputElement>('input[name="title"]')!,"Updated browser event");await press(button("Save event"));await until(()=>!document.querySelector('[role="dialog"]'));
 check([...document.querySelectorAll(".fc-event-title")].some(e=>e.textContent==="Updated browser event"),"event editing persists");
 await press([...document.querySelectorAll<HTMLElement>(".fc-event")].find(e=>e.textContent?.includes("Updated browser event")));await until(()=>!!button("Delete"));await press(button("Delete"));
 check(document.body.textContent?.includes("linked copies"),"delete confirmation discloses sync propagation");await press(button("Delete event"));await until(()=>!document.querySelector('[role="dialog"]'));
 await press(button("Connections"));check(document.body.textContent?.includes("iCloud")&&document.body.textContent?.includes("Google"),"native provider connections");
 check(document.body.textContent?.includes("Same calendar names stay in sync"),"matching-name mapping explained");
 check([...document.querySelectorAll<HTMLElement>('input[type="password"]')].every(e=>e.getBoundingClientRect().height===0),"credential forms hidden until requested");
 await press(button("Connect iCloud"));check(!!document.querySelector('input[name="password"][type="password"][data-metis-sensitive]'),"iCloud protected input");
 check(document.body.textContent?.includes("app-specific password"),"iCloud app password guidance");
 await press([...document.querySelectorAll<HTMLElement>("summary")].find(e=>e.textContent?.includes("Google setup")));
 check(!!document.querySelector('input[name="clientSecret"][type="password"][data-metis-sensitive]'),"Google protected client setup");
 const dialog=document.querySelector<HTMLElement>('[role="dialog"]')!,r=dialog.getBoundingClientRect();check(r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,"connection dialog fits viewport");
 document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));await wait();
 await fetch("/report",{method:"POST",body:JSON.stringify({width:innerWidth,results})});
}
const params=new URLSearchParams(location.search);
const start=()=>run().catch(async e=>{results.push("FAIL "+String(e));await fetch("/report",{method:"POST",body:JSON.stringify({width:innerWidth,results})});});
if(params.has("wait")){
 const launch=document.createElement("button");launch.textContent="Run UI checks";launch.style.cssText="position:fixed;bottom:0;right:0;z-index:9999";launch.onclick=()=>{launch.remove();void start();};document.body.append(launch);
}else if(!params.has("manual"))void start();
