import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CODEX_JSONL_MAX_BYTES, PORTABLE_CHAT_TRANSCRIPT_FORMAT, convertCodexChatText } from "../shared/contracts/codex-chat-transcript.mjs";

const at = "2026-11-30T10:00:00.000Z";
const header = { timestamp:at, type:"session_meta", payload:{ id:"private-id", cwd:"/private/workspace", model_provider:"private-provider" } };
const event = (type, extra={}) => ({ timestamp:at, type:"event_msg", payload:{type,...extra} });
const lines = (...entries) => [header,...entries].map(value=>JSON.stringify(value)).join("\n")+"\n";

test("Codex conversion keeps only supported text events in file order", () => {
  const source = lines(
    {type:"response_item",payload:{type:"message",role:"developer",content:"system-secret"}},
    {type:"response_item",payload:{type:"message",role:"user",content:"duplicate-user-text"}},
    event("user_message",{message:"Größen prüfen\r\n  zweite Zeile ",images:["private/image.png"]}),
    event("agent_reasoning",{text:"reasoning-secret"}),
    {type:"response_item",payload:{type:"function_call",arguments:"tool-arguments"}},
    event("token_count",{info:{input_tokens:45}}),
    event("agent_message_delta",{delta:"duplicate-partial"}),
    event("agent_message",{message:"Erledigt.",moderation:{internal_id:"moderation-secret"}}),
    event("user_message",{message:"",images:["image-only"]}),
  );
  const result = convertCodexChatText("\uFEFF"+source.replaceAll("\n","\r\n")," QA transcript ");
  assert.deepEqual(result,{
    format:PORTABLE_CHAT_TRANSCRIPT_FORMAT,title:"QA transcript",
    messages:[{role:"user",text:"Größen prüfen\n  zweite Zeile "},{role:"assistant",text:"Erledigt."}],
  });
  assert.doesNotMatch(JSON.stringify(result),/secret|private|duplicate|image-only/);
});

test("foreign or malformed exports fail without an incomplete transcript or source text in the error", () => {
  for(const [input,error] of [
    [JSON.stringify({type:"event_msg",payload:{type:"user_message",message:"private-text"}}),/session_meta/],
    [lines(event("user_message",{message:"private-text"}))+'{private-text',/Invalid JSON on line 3/],
    [lines(header),/one session/],
    [lines(event("agent_message",{message:{not:"private-text"}})),/Invalid message text/],
    [lines(event("agent_reasoning",{message:"private-text"})),/No supported text/],
    [lines({type:"event_msg",payload:null}),/Invalid rollout event/],
  ]) {
    assert.throws(()=>convertCodexChatText(input), e=>error.test(e.message)&&!e.message.includes("private-text"));
  }
});

test("conversion bounds source, record count, message bytes and total text without truncating", () => {
  assert.throws(()=>convertCodexChatText("x".repeat(CODEX_JSONL_MAX_BYTES+1)),/16 MiB/);
  assert.throws(()=>convertCodexChatText(lines(event("user_message",{message:"é".repeat(16*1024+1)}))),/text limits/);
  assert.throws(()=>convertCodexChatText(lines(...Array.from({length:501},()=>event("agent_message",{message:"ok"})))),/text limits/);
  assert.throws(()=>convertCodexChatText(lines(...Array.from({length:17},()=>event("agent_message",{message:"x".repeat(32*1024)})))),/text limits/);
  assert.throws(()=>convertCodexChatText(lines(event("user_message",{message:"ok"})),"Line\nBreak"),/single line/);
});

test("the offline CLI converts exactly one explicitly chosen UTF-8 file", () => {
  const dir=mkdtempSync(path.join(os.tmpdir(),"metis-codex-text-"));
  try{
    const script=fileURLToPath(new URL("../scripts/convert-codex-chat.mjs",import.meta.url));
    const run=(...args)=>spawnSync(process.execPath,[script,...args],{cwd:dir,encoding:"utf8",timeout:6500});
    const file=path.join(dir,"selected.jsonl");
    writeFileSync(file,lines(event("user_message",{message:"One chosen file"}),event("agent_message",{message:"Second visible message"})));
    writeFileSync(path.join(dir,"ignored.jsonl"),lines(event("agent_message",{message:"Unselected file must not be read"})));
    const good=run(file,"Explicit title");
    assert.equal(good.status,0,good.stderr);
    assert.equal(good.stderr,"");
    assert.deepEqual(JSON.parse(good.stdout),{
      format:PORTABLE_CHAT_TRANSCRIPT_FORMAT,title:"Explicit title",
      messages:[{role:"user",text:"One chosen file"},{role:"assistant",text:"Second visible message"}],
    });
    const special=path.join(dir,"not-a-file.jsonl");mkdirSync(special);
    const blocked=run(special);assert.equal(blocked.status,1);assert.equal(blocked.stdout,"");assert.match(blocked.stderr,/regular file/);
    if(process.platform!=="win32"){
      const alias=path.join(dir,"link.jsonl");symlinkSync(file,alias);
      const linked=run(alias);assert.equal(linked.status,1);assert.equal(linked.stdout,"");assert.match(linked.stderr,/regular file/);
    }
    const broken=path.join(dir,"broken.jsonl");writeFileSync(broken,Buffer.from([0xff,0xfe,0xff]));
    const invalid=run(broken);assert.equal(invalid.status,1);assert.equal(invalid.stdout,"");assert.match(invalid.stderr,/UTF-8/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
