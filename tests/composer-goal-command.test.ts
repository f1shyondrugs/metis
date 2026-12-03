import { readShellFixtureSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { consumeSlashTrigger, slashTrigger } from "../features/chat/composer/slash-commands";
import { retainComposerDraftReferences } from "../shared/references/composer-references";

const source = ts.createSourceFile("app-shell.tsx", readShellFixtureSource(), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function shell<R>(name: string, context: object): R {
  let declaration: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) declaration = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(declaration, name);
  const js = ts.transpileModule(declaration + "\n" + name + ";", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return vm.runInNewContext(js, context) as R;
}

test("selecting /goal inline uses the normal slash path and preserves both sides of the draft", () => {
  for (const input of ["/goal Keep @Specs", "Keep @Specs /goal and send later."]) {
    const cursor = input.indexOf("/goal"), trigger = slashTrigger(input, cursor + "/goal".length);
    assert.ok(trigger);
    let draft = input, dismissals = 0, syncs = 0;
    let invocation: { cursor?: number } | undefined;
    const select = shell<(command: object) => void>("selectSlashCommand", {
      slashMenu:{trigger,path:[],query:"goal"},
      textareaRef:{current:{value:input}}, draftInputRef:{current:input}, consumeSlashTrigger,
      dismissSlashMenu:()=>dismissals++,
      setInput:(value:string)=>{draft=value;}, setComposerSyncNonce:()=>syncs++,
      focusComposerAfterPicker:()=>assert.fail("The goal editor owns focus until dismissed."),
    });
    select({id:"goal",restoreFocus:false,run:(context: {cursor?:number})=>{invocation=context;}});
    assert.equal(draft, cursor ? "Keep @Specs and send later." : "Keep @Specs");
    assert.equal(invocation?.cursor, cursor);
    assert.equal(dismissals, 1);
    assert.equal(syncs, 1);
  }
});

type GoalCandidate={kind:string;id:string;label:string};
const specs: GoalCandidate={kind:"note",id:"fixture-note",label:"Specs"};

function fixture(active: string | null = "chat-a", fail = false) {
  const target={current:active};
  const requests: Array<{url:string;method:string;payload:unknown}>=[];
  const cache = new Map([["chat-a",{sessionState:{input:"Stay in the composer",browserUrl:"fixture browser",goal:"Old"}}]]);
  const updates: string[]=[];
  let created=0;
  const apply=shell<(value:string,expected:string|null,references:GoalCandidate[])=>Promise<string|null>>("saveComposerGoal",{
    activeChatIdRef:target, chatCacheRef:{current:cache}, retainComposerDraftReferences,
    ensureChatId:async()=>{created++;target.current="created";return "created";},
    fetch:async (url:string, init:RequestInit)=>{
      requests.push({url,method:init.method!,payload:JSON.parse(String(init.body))});
      return {ok:!fail};
    },
    setChatGoal:(goal:string)=>updates.push(goal),setChatGoalReferences:(_refs:GoalCandidate[])=>{},
  });
  return {target,requests,cache,updates,apply,created:()=>created};
}

test("the goal action patches only the captured chat and never sends or rewrites its composer", async () => {
  const f=fixture();
  assert.equal(await f.apply("Read @notes Specs","chat-a",[specs,specs]),"chat-a");
  assert.deepEqual(f.requests,[{url:"/api/chats/chat-a",method:"PATCH",payload:{sessionState:{goal:"Read @notes Specs",goalReferences:[specs]}}}]);
  assert.equal(f.cache.get("chat-a")?.sessionState.input,"Stay in the composer");
  assert.equal(f.cache.get("chat-a")?.sessionState.browserUrl,"fixture browser");
  assert.deepEqual(f.updates,["Read @notes Specs"]);
  await f.apply("","chat-a",[specs]);
  assert.deepEqual(f.requests[1].payload,{sessionState:{goal:null,goalReferences:[]}});
  f.target.current="chat-b";
  await assert.rejects(()=>f.apply("Do not cross","chat-a",[]),/chat changed/i);
  assert.equal(f.requests.length,2);
});

test("failed saves leave the stored goal unchanged; a new goal can create just the current draft chat", async () => {
  const rejected=fixture("chat-a",true);
  await assert.rejects(()=>rejected.apply("Failure","chat-a",[]),/could not save/i);
  assert.equal(rejected.cache.get("chat-a")?.sessionState.goal,"Old");
  assert.deepEqual(rejected.updates,[]);
  const draft=fixture(null);
  assert.equal(await draft.apply("",null,[]),null);
  assert.equal(draft.created(),0);
  assert.equal(await draft.apply("Draft goal",null,[]),"created");
  assert.equal(draft.created(),1);
  assert.equal(draft.requests[0].url,"/api/chats/created");
});
