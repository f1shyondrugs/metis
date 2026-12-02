"use client";
import type {ConversionSource,DocumentKind} from "@/shared/contracts/document-conversion-types";
import { type WorkspaceFileRequest } from "@/shared/attachments/workspace-file-link";
import { useRef, useState } from "react";
import { WORKSPACE_MAX_WIDTH, WORKSPACE_MIN_WIDTH } from "@/features/workspace/workspace-layout";
import type { WorkspaceItem, ChatSessionState, TerminalTab } from "@/shared/contracts/chat-client";
import { WORKSPACE_WIDTH_STORAGE_KEY } from "@/features/app-shell/shell-layout-contract";

export function useWorkspacePanelState({ workspaceDefaultCwd }: {
  workspaceDefaultCwd: string;
}) {
  const [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const workspaceCreatePendingRef = useRef(false);
  const workspaceLinkRequestRef = useRef(0);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const lastWorkspaceDismissedAtRef = useRef<number | null>(null);
  const workspaceWasOpenRef = useRef(false);
  const [workspaceMounted, setWorkspaceMounted] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<NonNullable<ChatSessionState["workspaceTab"]>>("canvas");
  const [workspaceFullscreen, setWorkspaceFullscreen] = useState(false);
  const workspaceAutoCollapsedSidebarRef = useRef(false);
  const sidebarRevealPinnedRef = useRef(false);
  const [remoteTerminalCwd, setRemoteTerminalCwd] = useState(workspaceDefaultCwd);
  const [remoteFileCwd, setRemoteFileCwd] = useState(workspaceDefaultCwd);
  const [workspaceOpenFile, setWorkspaceOpenFile] = useState("");
  const [workspaceFileRequest, setWorkspaceFileRequest] = useState<WorkspaceFileRequest | null>(null);
  const [terminalTabs, setTerminalTabs] = useState<TerminalTab[]>([]);
  const [activeTerminalTabId, setActiveTerminalTabId] = useState<string | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(() => {
    if (typeof window === "undefined") return 520;
    const saved = Number(localStorage.getItem(WORKSPACE_WIDTH_STORAGE_KEY));
    return Number.isFinite(saved)
      ? Math.min(WORKSPACE_MAX_WIDTH, Math.max(WORKSPACE_MIN_WIDTH, saved))
      : 380;
  });
  const [workspaceWidthInput, setWorkspaceWidthInput] = useState(() => String(
    typeof window === "undefined" ? 380 : (() => {
      const saved = Number(localStorage.getItem(WORKSPACE_WIDTH_STORAGE_KEY));
      return Number.isFinite(saved)
        ? Math.min(WORKSPACE_MAX_WIDTH, Math.max(WORKSPACE_MIN_WIDTH, saved))
        : 380;
    })(),
  ));
  const [documentConversion,setDocumentConversion]=useState<{source:ConversionSource;target:DocumentKind}|null>(null);
  const workspaceListSaveTimerRef = useRef<number | null>(null);
  return {
    workspaces, setWorkspaces, activeWorkspaceId, setActiveWorkspaceId, creatingWorkspace,
    setCreatingWorkspace, workspaceCreatePendingRef, workspaceLinkRequestRef, workspaceOpen,
    setWorkspaceOpen, lastWorkspaceDismissedAtRef, workspaceWasOpenRef, workspaceMounted,
    setWorkspaceMounted, workspaceTab, setWorkspaceTab, workspaceFullscreen, setWorkspaceFullscreen,
    workspaceAutoCollapsedSidebarRef, sidebarRevealPinnedRef, remoteTerminalCwd, setRemoteTerminalCwd,
    remoteFileCwd, setRemoteFileCwd, workspaceOpenFile, setWorkspaceOpenFile, workspaceFileRequest,
    setWorkspaceFileRequest, terminalTabs, setTerminalTabs, activeTerminalTabId, setActiveTerminalTabId,
    workspaceWidth, setWorkspaceWidth, workspaceWidthInput, setWorkspaceWidthInput, documentConversion,
    setDocumentConversion, workspaceListSaveTimerRef,
  };
}
