import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {resolveReferenceQuery,REFERENCE_SHORTCUTS} from "../shared/references/reference-query";
import {composerMentionQuery,replaceComposerMention} from "../shared/references/composer-references";
import {REFERENCE_KINDS} from "../shared/references/reference-search";
import {RichUserText} from "../features/chat/transcript/rich-user-text";
import {ReferenceLink,ReferencePreviewContent} from "../shared/references/reference-link-view";
import {PublicMarkdownContext} from "../shared/sharing/public-markdown-context";
import type {PublicMarkdownShare} from "../shared/sharing/public-markdown";
import {parseRichUserText} from "../shared/references/user-text-links";
Object.assign(globalThis,{React});

test("all category shortcuts accept space or colon queries, case insensitive",()=>{
  for(const kind of REFERENCE_KINDS){
    const shortcut=REFERENCE_SHORTCUTS[kind];
    assert.deepEqual(resolveReferenceQuery(shortcut),{kind,query:""});
    assert.deepEqual(resolveReferenceQuery("@"+shortcut.toUpperCase()+": Straße notes:next"),{kind,query:"Straße notes:next"});
    assert.deepEqual(resolveReferenceQuery(shortcut+":"),{kind,query:""});
    assert.deepEqual(resolveReferenceQuery("@"+shortcut+" Straße notes:next"),{kind,query:"Straße notes:next"});
    assert.deepEqual(resolveReferenceQuery(shortcut.toUpperCase()+"   two words  "),{kind,query:"two words  "});
    assert.deepEqual(resolveReferenceQuery(shortcut+"\tquery"),{kind,query:"query"});
    assert.deepEqual(resolveReferenceQuery(shortcut+" "),{kind,query:""});
  }
  assert.deepEqual(resolveReferenceQuery("notizen:Prüfung"),{kind:"note",query:"Prüfung"});
  assert.deepEqual(resolveReferenceQuery("@Notizen Prüfung morgen"),{kind:"note",query:"Prüfung morgen"});
  assert.deepEqual(resolveReferenceQuery("plain multi-word query","note"),{kind:"note",query:"plain multi-word query"});
  for(const query of ["cha","chatsheet","chatsheet extra","unknown:term","unknown term","https://example.test","constructor","constructor term","toString","__proto__"])
    assert.deepEqual(resolveReferenceQuery(query),{kind:null,query});
  assert.deepEqual(resolveReferenceQuery("term","chat"),{kind:"chat",query:"term"});
});

test("the exact @fi shortcut scopes workspace paths without capturing ordinary titles",()=>{
  assert.deepEqual(resolveReferenceQuery("@fi"),{kind:"file",query:""});
  assert.deepEqual(resolveReferenceQuery("@FI: /opt/fixture"),{kind:"file",query:"/opt/fixture"});
  for(const query of ["f","fix plan","filesystem","fi_report"]){
    assert.deepEqual(resolveReferenceQuery(query),{kind:null,query});
  }
  const text="Inspect @fi /opt/fixture later";
  const mention=composerMentionQuery(text,text.indexOf(" later"))!;
  assert.deepEqual(resolveReferenceQuery(mention.query),{kind:"file",query:"/opt/fixture"});
  assert.equal(replaceComposerMention(text,mention,"notes.md")?.value,"Inspect @notes.md later");
});

test("scoped searches preserve the raw mention range and replace the whole prefix once",()=>{
  for(const raw of ["chats:Mathe","chats Mathe","chats   Mathe"]){
    const text="😀 use @"+raw+" later",end=text.indexOf(" later");
    const mention=composerMentionQuery(text,end)!;
    assert.equal(mention.query,raw);
    assert.deepEqual(resolveReferenceQuery(mention.query),{kind:"chat",query:"Mathe"});
    assert.equal(replaceComposerMention(text,mention,"Mathe course")?.value,"😀 use @Mathe course later");
    assert.equal(replaceComposerMention("new draft",mention,"Mathe course"),null);
  }
});

test("selected mentions are real icon links, dotted-underlined, and preserve device routing",()=>{
  for(const kind of REFERENCE_KINDS){
    const reference={kind,id:"ref",label:"Selected",path:kind==="browser"?"https://example.invalid":"/fixture/file",target:"client:fixture",chatId:"source-chat"};
    const html=renderToStaticMarkup(<RichUserText content="Open @Selected" references={[reference]}/>);
    assert.match(html,/<a /);assert.match(html,/decoration-dotted/);
    assert.match(html,new RegExp('data-reference-kind="'+kind+'"'));
    assert.match(html,new RegExp('data-link-icon-kind="'+kind+'"'));
    assert.match(html,/@Selected/);
    if(kind==="chat")assert.match(html,/href="\/\?c=source-chat"/);
    if(kind==="file")assert.match(html,/target=client%3Afixture/);
  }
});

test("new and legacy file mention text links to the same exact workspace path",()=>{
  const reference={kind:"file" as const,id:"workspace:/fixture/Daily notes.md",label:"Daily notes.md",path:"/fixture/Daily notes.md",target:"server"};
  for(const mention of ["@Daily notes.md","@files Daily notes.md"]){
    const html=renderToStaticMarkup(<RichUserText content={mention} references={[reference]}/>);
    assert.match(html, /data-reference-kind="file"/);
    assert.match(html, /path=%2Ffixture%2FDaily\+notes.md/);
  }
});

test("unselected labels and invalid identities stay inert; prefixes and emails never become mentions",()=>{
  const html=renderToStaticMarkup(<RichUserText content="mail@Road @Roadmap @Road" references={[{kind:"chat",id:"id",label:"Road"}]}/>);
  assert.equal((html.match(/data-reference-kind=/g)||[]).length,1);
  assert.match(html,/mail@Road @Roadmap/);
  const invalid=renderToStaticMarkup(<ReferenceLink reference={{kind:"chat",id:"",label:"Invalid"}}/>);
  assert.doesNotMatch(invalid,/<a /);
  assert.equal(parseRichUserText("@Roadmap mail@Road",["Road"]).some(part=>part.kind==="mention"),false);
});

test("public rendering stays inert and metadata tooltips never expose raw snapshots",()=>{
  const reference={kind:"terminal" as const,id:"session",label:"Build",detail:"Remote terminal",content:"PRIVATE RAW OUTPUT",target:"client:fixture"};
  const html=renderToStaticMarkup(<PublicMarkdownContext.Provider value={{noteIds:[],assets:{}} satisfies PublicMarkdownShare}><ReferenceLink reference={reference}/></PublicMarkdownContext.Provider>);
  assert.doesNotMatch(html,/<a |data-reference-kind/);
  const preview=renderToStaticMarkup(<ReferencePreviewContent reference={reference}/>);
  assert.match(preview,/Remote terminal/);assert.doesNotMatch(preview,/PRIVATE RAW OUTPUT/);
});

test("longest label wins once and generic saved links use reference navigation",()=>{
  const html=renderToStaticMarkup(<RichUserText content="@Road map @Road [Chat](metis://reference/chat/id?label=Title)" references={[{kind:"note",id:"long",label:"Road map"},{kind:"chat",id:"short",label:"Road"}]}/>);
  assert.equal((html.match(/data-reference-kind=/g)||[]).length,3);
  assert.match(html,/href="note:\/\/long"/);
  assert.match(html,/>Chat<\/a>/);
});
