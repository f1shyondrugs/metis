import {test} from "node:test";
import assert from "node:assert/strict";
import {Schema, type Node} from "@tiptap/pm/model";
import {DOCUMENT_FIND_EVENT, DOCUMENT_FIND_LIMIT, findRichTextRanges, findTextRanges, isDocumentFindShortcut, requestDocumentFind} from "../shared/editor/document-find";

test("find treats punctuation as literal, stays case-insensitive and caps large result sets", () => {
  assert.deepEqual(findTextRanges("a.c A.C abc", "a.c"), [{from:0,to:3},{from:4,to:7}]);
  assert.deepEqual(findTextRanges("here", ""), []);
  assert.equal(findTextRanges("a".repeat(DOCUMENT_FIND_LIMIT + 100), "a").length, DOCUMENT_FIND_LIMIT);
  assert.deepEqual(findTextRanges("a  b a b", "  "), [{from:1,to:3}]);
});

test("rich-document search crosses formatting but never crosses blocks or inline atoms", () => {
  const s = new Schema({nodes:{
    doc:{content:"paragraph+"},paragraph:{content:"inline*"},
    hard_break:{inline:true,group:"inline"},text:{group:"inline"},
  },marks:{strong:{}}});
  const p=(...nodes: Node[])=>s.node("paragraph",null,nodes);
  const doc=s.node("doc",null,[
    p(s.text("Red "),s.text("apple",[s.mark("strong")]),s.node("hard_break"),s.text("RED")),
    p(s.text("apple")),
  ]);
  assert.deepEqual(findRichTextRanges(doc,"red apple"),[{from:1,to:10}]);
  assert.deepEqual(findRichTextRanges(doc,"appleRED"),[]);
  for (const range of findRichTextRanges(doc,"apple")) assert.equal(doc.textBetween(range.from,range.to),"apple");
  assert.equal(findRichTextRanges(doc,"apple").length,2);
});

test("document keyboard routing prefers focused content and skips inactive workspaces", () => {
  const calls:string[]=[];
  function target(name:string, hidden=false, handled=true) {
    return {
      closest:()=> hidden ? {} : null, getClientRects:()=>[{}],
      dispatchEvent(event: Event) {
        assert.equal(event.type,DOCUMENT_FIND_EVENT);
        assert.equal(event.cancelable,true);
        calls.push(name);
        return !handled;
      },
    } as unknown as Element;
  }
  const stale=target("hidden",true), left=target("left"), right=target("right"), external=target("external");
  const scope={querySelectorAll:()=>[stale,left,right],contains:(x:Element)=>x!==external} as unknown as Element;
  const source=(x:Element)=>({closest:()=>x} as unknown as Element);
  assert.equal(requestDocumentFind(scope,source(right)),true);
  assert.deepEqual(calls,["right"]);
  calls.length=0;
  assert.equal(requestDocumentFind(scope,source(external)),true);
  assert.deepEqual(calls,["left"]);
  assert.equal(requestDocumentFind(null,source(right)),false);
});

test("only unmodified, non-composing Ctrl/Cmd+F is a document find shortcut", () => {
  const base={key:"F",ctrlKey:true,metaKey:false,altKey:false,shiftKey:false,isComposing:false,defaultPrevented:false};
  assert(isDocumentFindShortcut(base));
  assert(isDocumentFindShortcut({...base,ctrlKey:false,metaKey:true}));
  for(const key of ["altKey","shiftKey","isComposing","defaultPrevented"] as const) assert(!isDocumentFindShortcut({...base,[key]:true}));
  assert(!isDocumentFindShortcut({...base,key:"G"}));
});
