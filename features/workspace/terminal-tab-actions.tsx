"use client";
import { createClientId } from "@/shared/contracts/client-id";
import type { TerminalTab } from "@/shared/contracts/chat-client";


type createTerminalTabActionsBindings = {
  setActiveTerminalTabId: React.Dispatch<React.SetStateAction<string | null>>;
  setRemoteTerminalCwd: React.Dispatch<React.SetStateAction<string>>;
  terminalTabs: import("@/shared/contracts/chat-client").TerminalTab[];
  remoteTerminalCwd: string;
  workspaceDefaultCwd: string;
  setTerminalTabs: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").TerminalTab[]>>;
  activeTerminalTabId: string | null;
};
export function createTerminalTabActions({
  setActiveTerminalTabId, setRemoteTerminalCwd, terminalTabs, remoteTerminalCwd, workspaceDefaultCwd,
  setTerminalTabs, activeTerminalTabId,
}: createTerminalTabActionsBindings) {


  function selectTerminalTab(tab: TerminalTab) {
    setActiveTerminalTabId(tab.id);
    setRemoteTerminalCwd(tab.cwd);
  }

  function openTerminalTab() {
    const id = `terminal-${createClientId()}`;
    const tab: TerminalTab = {
      id,
      title: `Terminal ${terminalTabs.length + 1}`,
      cwd: remoteTerminalCwd || workspaceDefaultCwd,
    };
    setTerminalTabs((current) => [...current, tab].slice(-20));
    setActiveTerminalTabId(id);
    setRemoteTerminalCwd(tab.cwd);
  }

  function closeTerminalTab(id: string) {
    if (terminalTabs.length <= 1) return;
    const nextTabs = terminalTabs.filter((tab) => tab.id !== id);
    const nextActiveId = activeTerminalTabId === id
      ? nextTabs[Math.max(0, terminalTabs.findIndex((tab) => tab.id === id) - 1)]?.id
      : activeTerminalTabId;
    setTerminalTabs(nextTabs);
    setActiveTerminalTabId(nextActiveId || nextTabs[0].id);
    setRemoteTerminalCwd(nextTabs.find((tab) => tab.id === (nextActiveId || nextTabs[0].id))?.cwd || workspaceDefaultCwd);
  }
  return { selectTerminalTab, openTerminalTab, closeTerminalTab };
}
