import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {SharedBrandMark} from "../features/sharing/shared-brand-mark";
Object.assign(globalThis,{React});

test("shared notebook branding links to the official homepage, chat branding remains non-interactive", () => {
  const notebook=renderToStaticMarkup(<SharedBrandMark link/>);
  assert.match(notebook,/<a href="https:\/\/metis\.f1shy312\.com\/" target="_blank" rel="noopener noreferrer" aria-label="Metis website"/);
  assert.match(notebook,/favicon\.svg/);
  const chat=renderToStaticMarkup(<SharedBrandMark className="fixed left-3 top-3"/>);
  assert.match(chat,/aria-label="Metis" role="img"/);
  assert.match(chat,/fixed left-3 top-3/);
  assert.doesNotMatch(chat,/href=|<a /);
});

test("public pages place each mark inside the intended visible region without a share-token link", () => {
  const chat=readFileSync(new URL("../app/share/shared-chat-view.tsx",import.meta.url),"utf8");
  const note=readFileSync(new URL("../features/notebooks/shared-note-tree.tsx",import.meta.url),"utf8");
  assert.match(chat,/data-share-scroll[^>]*>\s*<SharedBrandMark className="fixed left-3 top-3 z-20"/);
  assert.match(note,/<aside aria-label="Shared note tree"[\s\S]*?<SharedBrandMark link \/>/);
});
