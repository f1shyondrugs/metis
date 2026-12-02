import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const shellSource = readShellSource();

test("mobile sidebar stays open when selecting or creating a chat", () => {
  const sidebarStart = shellSource.indexOf("renderChat={(chat) => {");
  const sidebarEnd = shellSource.indexOf("onOpenProject={openProjectHome}", sidebarStart);
  assert.ok(sidebarStart >= 0 && sidebarEnd > sidebarStart, "chat rows and creation handlers should be present");
  const sidebarSource = shellSource.slice(sidebarStart, sidebarEnd);

  assert.doesNotMatch(sidebarSource, /setMobileNavOpen\(false\)/);
});

test("loading or creating a chat does not implicitly dismiss the mobile sidebar", () => {
  const switchModule = readFileSync(new URL("../features/chat/session/use-chat-switch.tsx", import.meta.url), "utf8");
  assert.match(switchModule, /const openDraft = useCallback/);
  assert.match(switchModule, /const loadChat = useCallback/);
  assert.doesNotMatch(switchModule, /setMobileNavOpen\(false\)/);
});

test("route synchronization does not override an open mobile sidebar", () => {
  const routeStart = shellSource.indexOf("if (routeChatId === \"automations\" || routeView === \"automations\")");
  const routeEnd = shellSource.indexOf("useEffect(() =>", routeStart + 1);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, "route synchronization block should be present");
  const routeSource = shellSource.slice(routeStart, routeEnd);

  assert.doesNotMatch(routeSource, /setMobileNavOpen\(false\)/);
});
