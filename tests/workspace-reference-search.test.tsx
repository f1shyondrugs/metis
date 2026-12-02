import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReferencePicker } from "../shared/references/reference-picker";
import { createReferenceLookup, type ReferenceResult } from "../shared/references/reference-search";
import { mergeWorkspaceReferenceFiles, searchWorkspaceReferenceFiles } from "../server/workspaces/workspace-reference-search";

Object.assign(globalThis, { React });

const fixture = realpathSync(mkdtempSync(path.join(os.tmpdir(), "metis-reference-files-")));
const root = path.join(fixture, "account", "Workspace");
const current = path.join(root, "ProjectA");
const opened = path.join(current, "Open Notes.md");
const foreign = path.join(fixture, "other-account");
mkdirSync(path.join(current, "ProjectArchive", "Nested"), { recursive: true });
mkdirSync(foreign);
writeFileSync(opened, "Visible only by this workspace.");
writeFileSync(path.join(current, "Some item.txt"), "Synthetic workspace reference.");
writeFileSync(path.join(current, "ProjectArchive", "Nested", "Open child.md"), "Subfolder content.");
writeFileSync(path.join(root, "OtherAndUnopened.txt"), "Not the focused workspace.");
writeFileSync(path.join(foreign, "FAKE_PRIVATE.txt"), "Synthetic other account name.");
symlinkSync(foreign, path.join(current, "Alien"));
test.after(() => rmSync(fixture, { recursive: true, force: true }));

const nativeSearch: Parameters<typeof searchWorkspaceReferenceFiles>[3] = async (args) => {
  // @ts-expect-error The serialized native worker has no TypeScript declaration.
  const { buildWorkspaceSearchProgram, normalizeWorkspaceSearch } = await import("../packages/mcp-gateway/src/tools/files/workspace-search.mjs");
  const request = normalizeWorkspaceSearch("file_search", args);
  const result = spawnSync(process.execPath, ["-"], {
    input: buildWorkspaceSearchProgram({ ...request, workspace: root }), encoding: "utf8", timeout: 5000,
  });
  if (result.status !== 0) throw new Error(result.stderr || "Search failed in its isolated fixture.");
  return JSON.parse(result.stdout);
};

test("the verified open file and folder come first and the picker renders full path and folder icon", async () => {
  const refs = await searchWorkspaceReferenceFiles(root, "", { directory: current, openFile: opened }, nativeSearch);
  assert.deepEqual(refs.map(item => item.path), [opened, current + "/"]);
  assert.match(refs[0].detail!, /Open Notes\.md · Open file/);
  assert.match(refs[1].detail!, /ProjectA\/ · Open folder/);
  const html = renderToStaticMarkup(<ReferencePicker id="test-file-picker" kind="file" query="" results={refs} loading={false}
    indexing={false} onIndex={() => {}} index={0} onCategory={() => {}} onQuery={() => {}} onSelect={() => {}} onKeyDown={() => {}} retry={() => {}} />);
  assert.ok(html.includes(opened), "full path disclosed in the workspace result");
  assert.ok(html.includes("lucide-folder"), "folder icon distinguishes the directory");
  const historicalDuplicate:ReferenceResult={kind:"file",id:"old:tool",label:"Open Notes.md",path:opened,target:"server"};
  const chatAttachment:ReferenceResult={kind:"file",id:"attachment",label:"Report.pdf",chatId:"other-chat",path:"opaque-stored-name"};
  assert.deepEqual(mergeWorkspaceReferenceFiles(refs, [historicalDuplicate, chatAttachment]).map(item => item.id), [...refs.map(item => item.id), "attachment"]);
});

test("absolute prefix completion preserves case, lists direct directory entries, and never follows symlinks", async () => {
  const caseSensitive = await searchWorkspaceReferenceFiles(root, current + "/Open", { directory: current, openFile: opened }, nativeSearch);
  assert.deepEqual(caseSensitive.map(item => item.path), [opened]);
  const wrongCase = await searchWorkspaceReferenceFiles(root, current + "/open", {}, nativeSearch);
  assert.deepEqual(wrongCase, []);
  const listing = await searchWorkspaceReferenceFiles(root, current + "/", {}, nativeSearch);
  assert.deepEqual(new Set(listing.map(item => item.path)), new Set([
    opened, path.join(current, "Some item.txt"), path.join(current, "ProjectArchive") + "/",
  ]));
  assert.deepEqual(await searchWorkspaceReferenceFiles(root, current + "/Alien/", { openFile: path.join(current,"Alien","FAKE_PRIVATE.txt") }, nativeSearch), []);
});

test("out-of-root, traversal and malformed hints do not issue a filesystem search", async () => {
  let attempts = 0;
  const observed: typeof nativeSearch = async args => { attempts++; return nativeSearch(args); };
  for (const input of [foreign + "/", root + "/../", "//host/share", root + "/\n"]) {
    assert.deepEqual(await searchWorkspaceReferenceFiles(root, input, { directory: current, openFile: opened }, observed), []);
  }
  assert.deepEqual(await searchWorkspaceReferenceFiles(root, "", {
    directory: foreign, openFile: path.join(foreign, "FAKE_PRIVATE.txt"),
  }, observed), []);
  assert.equal(attempts, 0);
  const cancelled = new AbortController();
  cancelled.abort();
  assert.deepEqual(await searchWorkspaceReferenceFiles(root, "", {directory:current}, observed, cancelled.signal), []);
  assert.equal(attempts, 0);
});

test("name search expands inside the open directory and avoids other folders", async () => {
  const refs = await searchWorkspaceReferenceFiles(root, "open", { directory: current, openFile: opened }, nativeSearch);
  assert.equal(refs[0]?.path, opened);
  assert.ok(refs.some(item => item.path === path.join(current,"ProjectArchive","Nested","Open child.md")));
  assert.ok(refs.every(item => item.path?.startsWith(current + "/")));
});

test("workspace hints are ephemeral headers restricted to Files and never part of the search URL", async () => {
  const seen: Array<{ url: string; headers: Headers }> = [];
  const fetcher: typeof fetch = async (url, options) => {
    seen.push({ url: String(url), headers: new Headers(options?.headers) });
    return Response.json({ results: [] });
  };
  const lookup = createReferenceLookup(fetcher);
  const inputs = { query: "", key: "file", workspaceDirectory: current, workspaceFile: opened };
  await lookup.load({ ...inputs, kind:"file" }, () => {});
  await lookup.load({ ...inputs, kind:"note" }, () => {});
  assert.equal(decodeURIComponent(seen[0].headers.get("x-metis-reference-directory")!), current);
  assert.equal(decodeURIComponent(seen[0].headers.get("x-metis-reference-file")!), opened);
  assert.equal(seen[1].headers.has("x-metis-reference-file"), false);
  assert.equal(seen[1].headers.has("x-metis-reference-directory"), false);
  assert.ok(seen.every(item => !item.url.includes("Workspace") && !item.url.includes("Open")));
});
