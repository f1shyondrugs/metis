"use client";
import { type WorkspaceCommandTab } from "@/features/chat/composer/composer-command-picker";
import type { DocumentKind } from "@/shared/contracts/document-conversion-types";
import { toast } from "sonner";
import type { WorkspaceItem } from "@/shared/contracts/chat-client";


type createWorkspaceNavigationActionsBindings = {
  activeChatId: string | null;
  setDocumentConversion: React.Dispatch<React.SetStateAction<{ source: import("@/shared/contracts/document-conversion-types").ConversionSource; target: import("@/shared/contracts/document-conversion-types").DocumentKind; } | null>>;
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  setWorkspaceFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  workspaces: import("@/server/db/store").WorkspaceItem[];
  activeWorkspaceId: string | null;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceMounted: React.Dispatch<React.SetStateAction<boolean>>;
  createWorkspace: (type: "canvas" | "plan", sourceUrl?: string | undefined) => Promise<void>;
  workspaceOpen: boolean;
  isAgentChat: boolean;
  browserEnabled: boolean;
};
export function createWorkspaceNavigationActions({
  activeChatId, setDocumentConversion, workspaceTab, setWorkspaceFullscreen, setWorkspaceOpen,
  workspaces, activeWorkspaceId, setActiveWorkspaceId, setWorkspaceTab, setWorkspaceMounted,
  createWorkspace, workspaceOpen, isAgentChat, browserEnabled,
}: createWorkspaceNavigationActionsBindings) {
  function chooseWorkspaceConversion(workspace:WorkspaceItem,target:DocumentKind){
    if(!activeChatId)return;
    setDocumentConversion({source:{kind:workspace.type,id:workspace.id,chatId:activeChatId,version:workspace.version||1,title:workspace.name,content:workspace.content},target});
  }

  function openWorkspaceTab(tab: WorkspaceCommandTab, toggle = false) {
    if (toggle && workspaceTab === tab) {
      setWorkspaceFullscreen(false);
      setWorkspaceOpen(false);
      return;
    }
    if (tab === "plan" || tab === "canvas") {
      const selected = workspaces.find(item => item.id === activeWorkspaceId && item.type === tab)
        || workspaces.find(item => item.type === tab);
      setActiveWorkspaceId(selected?.id ?? null);
    }
    setWorkspaceTab(tab);
    setWorkspaceMounted(true);
    setWorkspaceOpen(true);
  }

  async function createWorkspaceFromComposer(type: "canvas" | "plan") {
    try { await createWorkspace(type); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not create workspace."); }
  }

  function toggleWorkspace() {
    if (workspaceOpen) {
      setWorkspaceFullscreen(false);
      setWorkspaceOpen(false);
      return;
    }
    const selected = workspaces.find((item) => item.id === activeWorkspaceId) || workspaces[0];
    if (isAgentChat && (workspaceTab === "team" || (!selected && (workspaceTab === "canvas" || workspaceTab === "plan")))) {
      setWorkspaceTab("team");
      setWorkspaceMounted(true);
      setWorkspaceOpen(true);
      return;
    }
    if (selected) {
      setActiveWorkspaceId(selected.id);
      if (workspaceTab === "canvas" || workspaceTab === "plan") {
        setWorkspaceTab(selected.type);
      }
    } else if (workspaceTab === "canvas" || workspaceTab === "plan") {
      // An empty Canvas tab reads like a panel that never loaded. Open a real,
      // immediately useful surface instead; generated canvases/plans still
      // switch themselves into view as soon as they arrive.
      setWorkspaceTab(browserEnabled ? "browser" : "files");
    }
    setWorkspaceMounted(true);
    setWorkspaceOpen(true);
  }
  return { chooseWorkspaceConversion, openWorkspaceTab, createWorkspaceFromComposer, toggleWorkspace };
}
