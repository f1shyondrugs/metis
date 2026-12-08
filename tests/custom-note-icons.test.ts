import assert from "node:assert/strict";
import test from "node:test";
import {mkdtempSync,rmSync} from "node:fs";
import os from "node:os";import path from "node:path";
import sharp from "sharp";
import {MAX_NOTE_ICON,noteImageSource} from "../shared/references/note-image-icon";
const root=mkdtempSync(path.join(os.tmpdir(),"metis-custom-icon-"));
Object.assign(process.env,{CHAT_DATA_DIR:root,CHAT_DB_PATH:path.join(root,"test.sqlite"),AI_CHAT_ROOT:root,AGENT_CWD:root});
test.after(()=>rmSync(root,{recursive:true,force:true}));
test("cropped thumbnail accepts only scoped static raster input; normal notes save, copy and clear it as metadata", async()=>{
 const [auth,notes,route,icons]=await Promise.all([import("../server/auth/auth"),import("../server/agents/shared-context"),import("../app/api/notes/[id]/icon-image/route"),import("../shared/references/note-icon")]);
 const owner=auth.createUser("icon-artist","fixture-password"),other=auth.createUser("icon-observer","fixture-password");
 const note=notes.createNote({ownerId:owner.id,title:"Icon",content:"Unmodified body"});
 const context={params:Promise.resolve({id:note.id})}, cookie=(id:string)=>"ai_chat_auth="+auth.createUserSession(id).token;
 const png=new Uint8Array(await sharp({create:{width:64,height:64,channels:4,background:{r:170,g:55,b:90,alpha:0.65}}}).png().toBuffer());
 const submit=(bytes:Uint8Array,user=owner.id,type="image/png")=>route.POST(new Request("https://notes.example.test/api/notes/"+note.id+"/icon-image",{method:"POST",
   headers:{cookie:cookie(user),origin:"https://notes.example.test","content-type":type},body:Buffer.from(bytes)}),context);
 assert.equal((await submit(png,other.id)).status,404);
 assert.equal((await submit(png,owner.id,"image/svg+xml")).status,400);
 assert.equal((await submit(new Uint8Array(64*1024+1))).status,413);
 assert.equal((await submit(png.subarray(0,20))).status,400);
 const big=new Uint8Array(png);big.set([0,8,0,0],16);assert.equal((await submit(big)).status,400);
 const rsp=await submit(png);assert.equal(rsp.status,200);const {icon}=await rsp.json();
 assert(icon.length<=MAX_NOTE_ICON);const uri=noteImageSource(icon);assert(uri);
 assert.equal(icons.parseNoteIcon(icon)?.kind,"image");
 const meta=await sharp(Buffer.from(uri.split(",")[1],"base64")).metadata();assert.equal(meta.width,64);assert.equal(meta.height,64);
 const saved=notes.updateNote(note.id,{ownerId:owner.id,icon})!;
 assert.equal(saved.icon, icon);assert.equal(saved.content,note.content);assert.equal(notes.getNote(note.id,other.id),null);
 assert.equal(notes.createNote({ownerId:owner.id,title:"Copy",content:saved.content,icon:saved.icon}).icon,icon);
 for(const invalid of ["noteimg:AA==","noteimg:https://external.invalid/icon",icon+"QQ==","noteimg:"+"X".repeat(MAX_NOTE_ICON+1)]){
   assert.equal(icons.parseNoteIcon(invalid),null);assert.throws(()=>notes.updateNote(note.id,{ownerId:owner.id,icon:invalid}));
 }
 assert.equal(notes.updateNote(note.id,{ownerId:owner.id,icon:null})?.icon,null);
});
