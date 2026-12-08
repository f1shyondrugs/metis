import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {ReferencePicker} from "../shared/references/reference-picker";
import {REFERENCE_KINDS} from "../shared/references/reference-search";
Object.assign(globalThis,{React});
const props={id:"picker",kind:null,query:"",results:[],loading:false,indexing:false,retry(){},index:0,onIndex(){},onCategory(){},onQuery(){},onSelect(){},onKeyDown(){}} as const;
test("a composer-owned query renders only the list, results and status without duplicate input or back button",()=>{
  for (const kind of [null, "file"] as const) {
    const markup=renderToStaticMarkup(<ReferencePicker {...props} kind={kind} onQuery={undefined} />);
    assert.match(markup,/role="listbox" aria-label="Context references"/);
    assert.doesNotMatch(markup,/<input|All categories|Search context|Search files|Navigate|<kbd>Esc/);
  }
});
test("the shared picker offers all categories before searching and exposes accessible result selection",()=>{
 const categories=renderToStaticMarkup(<ReferencePicker {...props}/>);
 assert.equal((categories.match(/role="option"/g)||[]).length,REFERENCE_KINDS.length);
 assert.match(categories,/Search context/);assert.doesNotMatch(categories,/>Context<|Searching/);
 assert.match(categories,/aria-label="Devices"/);assert.match(categories,/@devices/);
 const results=renderToStaticMarkup(<ReferencePicker {...props} query="Launch" results={[{kind:"note",id:"child",label:"Launch checklist",detail:"Project / Parent / Subfile"}]}/>);
 assert.match(results,/title="Project \/ Parent \/ Subfile"/);
 assert.match(results,/aria-describedby="picker-option-0-detail"/);
 assert.match(results,/Launch checklist/);assert.match(results,/All categories/);assert.match(results,/aria-selected="true"/);
 assert.doesNotMatch(results,/aria-label="Files"/);
 const loading=renderToStaticMarkup(<ReferencePicker {...props} query="Launch" loading/>);
 assert.match(loading,/Searching/);
 const error=renderToStaticMarkup(<ReferencePicker {...props} query="Launch" error="Search timed out"/>);
 assert.match(error,/role="listbox"[^>]*><\/div><div role="alert"/);
 assert.doesNotMatch(error,/aria-activedescendant/);
 assert.match(error,/role="alert"/);assert.match(error,/Try again/);
    const incomplete=renderToStaticMarkup(<ReferencePicker {...props} query="Needle" notice="Some context is still being indexed. Search again shortly."/>);
    assert.match(incomplete,/Search is incomplete/);assert.doesNotMatch(incomplete,/No matching references/);
});
