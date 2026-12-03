"use client";
import { Plus, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { RemoteTerminal } from "@/features/workspace/tool-panel-lazy";

type WorkspaceTerminalPaneProps = {
  terminalTabs: import("@/shared/contracts/chat-client").TerminalTab[];
  activeTerminalTabId: string | null;
  selectTerminalTab: (tab: import("@/shared/contracts/chat-client").TerminalTab) => void;
  closeTerminalTab: (id: string) => void;
  openTerminalTab: () => void;
  setTerminalTabs: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").TerminalTab[]>>;
};

export function WorkspaceTerminalPane({ terminalTabs, activeTerminalTabId, selectTerminalTab, closeTerminalTab, openTerminalTab, setTerminalTabs }: WorkspaceTerminalPaneProps) {
  return (
              <>
                <div className="flex shrink-0 items-center gap-1 overflow-x-auto">
                  {terminalTabs.map((tab) => (
                    <div key={tab.id} className="flex shrink-0 items-center">
                      <Button
                        type="button"
                        size="xs"
                        variant={tab.id === activeTerminalTabId ? "secondary" : "ghost"}
                        className="h-7 max-w-36 truncate rounded-r-none text-xs"
                        onClick={() => selectTerminalTab(tab)}
                      >
                        {tab.title}
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant={tab.id === activeTerminalTabId ? "secondary" : "ghost"}
                        className="size-7 rounded-l-none"
                        disabled={terminalTabs.length <= 1}
                        aria-label={`Close ${tab.title}`}
                        onClick={() => closeTerminalTab(tab.id)}
                      >
                        <X className="size-3" />
                      </Button>
                    </div>
                  ))}
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0" aria-label="New terminal tab" onClick={openTerminalTab}>
                    <Plus className="size-3.5" />
                  </Button>
                </div>
                {(() => {
                  const activeTab = terminalTabs.find((tab) => tab.id === activeTerminalTabId) || terminalTabs[0];
                  if (!activeTab) return null;
                  return (
                    <RemoteTerminal
                      key={activeTab.id}
                      cwd={activeTab.cwd}
                      sessionId={activeTab.sessionId}
                      onSessionIdChange={(sessionId) => {
                        setTerminalTabs((current) => current.map((tab) => tab.id === activeTab.id ? { ...tab, sessionId } : tab));
                      }}
                    />
                  );
                })()}
              </>
  );
}
