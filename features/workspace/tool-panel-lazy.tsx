"use client";
import dynamic from "next/dynamic";


export const WorkspaceNotesPanel = dynamic(() => import("@/features/workspace/workspace-notes-panel").then((mod) => mod.WorkspaceNotesPanel));

export const RemoteFileEditor = dynamic(
  () => import("@/features/workspace/files/remote-file-editor").then((mod) => mod.RemoteFileEditor),
  { ssr: false },
);

export const RemoteTerminal = dynamic(
  () => import("@/features/workspace/remote-terminal").then((mod) => mod.RemoteTerminal),
  { ssr: false },
);

export const ServerMonitor = dynamic(() => import("@/features/settings/sections/server-monitor").then(module => module.ServerMonitor), { ssr: false });
