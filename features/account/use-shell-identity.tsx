"use client";
import { useRef, useState } from "react";
import { clientConfig } from "@/shared/contracts/client-config";
import { StatusPayload } from "@/features/account/account-shell-contract";

export function useShellIdentity({ defaultCwd }: {
  defaultCwd: string;
}) {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const authedRef = useRef<boolean | null>(null);
  const [username, setUsername] = useState(clientConfig.username);
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const workspaceDefaultCwd = status?.agentCwd?.trim() || defaultCwd.trim() || clientConfig.defaultCwd;
  const chatCacheScope = status?.agentCwd?.trim() || clientConfig.storagePrefix;
  const [setupStatus, setSetupStatus] = useState<{ needed: boolean; hasUsers: boolean } | null>(null);
  const [maintenanceState, setMaintenanceState] = useState<{ active?: boolean; reason?: string; logs?: string[] } | null>(null);
  return {
    authed, setAuthed, authedRef, username, setUsername, status, setStatus, workspaceDefaultCwd,
    chatCacheScope, setupStatus, setSetupStatus, maintenanceState, setMaintenanceState,
  };
}
