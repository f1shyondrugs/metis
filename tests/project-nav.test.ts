import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { filterProjectChats } from "../features/projects/project-chat-visibility";

const navSource = readFileSync(new URL("../features/projects/project-nav.tsx", import.meta.url), "utf8");
const filesRoute = readFileSync(new URL("../app/api/projects/[id]/files/route.ts", import.meta.url), "utf8");
const projectsSource = readFileSync(new URL("../server/projects/projects.ts", import.meta.url), "utf8");
const projectHomeSource = readFileSync(new URL("../features/projects/project-home.tsx", import.meta.url), "utf8");
const notesRoute = readFileSync(new URL("../app/api/notes/route.ts", import.meta.url), "utf8");

test("All project view shows chats from every project by default", () => {
 const chats = [{ id: "free" }, { id: "a", projectId: "a" }, { id: "b", projectId: "b" }];
 assert.deepEqual(filterProjectChats(chats, [{ id: "a" }, { id: "b" }]).map(chat => chat.id), ["free", "a", "b"]);
});

test("directly assigned roots show a project avatar; inherited children and unassigned chats do not", () => {
 const shellSource = readShellSource();
 const row = shellSource.slice(shellSource.indexOf("renderChat={(chat) => {"));
 assert.match(row, /c\.projectId && !c\.isSubchat && !c\.parentChatId \? \(\(\) => \{/);
 assert.match(row, /<ProjectAvatar/);
 assert.match(row, /label=\{project\.name\}/);
 assert.match(row, /sidebarProjects\.find\(\(item\) => item\.id === c\.projectId\)/);
 assert.match(row, /if \(!project\) return null/);
});

test("chat actions show move and project icons", () => {
 const shellSource = readShellSource();
 const menu = shellSource.slice(shellSource.indexOf("<DropdownMenuSubTrigger>"), shellSource.indexOf("<DropdownMenuItem\n                    onClick={() => void updateChatFlags", shellSource.indexOf("<DropdownMenuSubTrigger>")));
 assert.match(menu, /<FolderInput className="size-3\.5" \/>/);
 assert.match(menu, /<ProjectAvatar/);
 assert.match(menu, /icon=\{project\.icon \|\| "folder"\}/);
 assert.match(menu, /hasLogo=\{Boolean\(project\.logoStoredName\)\}/);
});

test("Project Hub uploads use the normal chat JSON-base64 contract", () => {
 assert.match(projectHomeSource, /headers: \{ "Content-Type": "application\/json" \}/);
 assert.match(projectHomeSource, /data: await fileToBase64\(file\)/);
 assert.match(filesRoute, /body\.data/);
 assert.match(projectsSource, /bytes\?: Buffer \| Uint8Array/);
});

test("project files are automatically included in every project chat context", () => {
 assert.match(projectsSource, /automatically available in every chat under this project/);
 assert.match(projectsSource, /projectFileContext\.join\("\\n"\)/);
 assert.match(projectsSource, /readProjectFileBytes\(project\.id, file\.id, ownerId\)/);
 const shellSource = readShellSource();
 assert.match(shellSource, /attachProjectFileToNextChat/);
 assert.match(shellSource, /addPendingFiles\(\[new File\(\[blob\], file\.name/);
});

test("internal learned facts stay out of the Shared Notes API", () => {
 assert.match(notesRoute, /\.filter\(\(note\) => note\.kind !== "learned_fact"\)/);
 assert.match(notesRoute, /note\.kind !== "learned_fact" && note\.projectId/);
});

test("new-project dialog stays mounted; closing it or creating still collapses mobile nav", () => {
 assert.match(navSource, /function openCreate\(\) \{\s*setCreateOpen\(true\);\s*\}/);
 assert.doesNotMatch(navSource, /function openCreate\(\) \{[^}]*onCollapseNav/);
 assert.match(navSource, /if \(!open\) onCollapseNav\?\.\(\)/);
 assert.match(navSource, /onOpenProject\(body\.project\.id\);\s*onCollapseNav\?\.\(\)/);
 const shellSource = readShellSource();
 assert.match(shellSource, /function openProjectHome\(projectId: string\) \{[\s\S]*?setMobileNavOpen\(false\)/);
});
