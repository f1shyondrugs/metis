"use client";
import { useCallback } from "react";
import type { MemoryItem } from "@/features/agents/memories-panel";
import { StatusPayload } from "@/features/account/account-shell-contract";

type UseRefreshShellStatusBindings = {
  setStatus: React.Dispatch<React.SetStateAction<import("@/features/account/account-shell-contract").StatusPayload | null>>;
  authedRef: React.RefObject<boolean | null>;
  setAuthed: React.Dispatch<React.SetStateAction<boolean | null>>;
  setUsername: React.Dispatch<React.SetStateAction<string>>;
  setSetupStatus: React.Dispatch<React.SetStateAction<{ needed: boolean; hasUsers: boolean; } | null>>;
};
export function useRefreshShellStatus(read: () => UseRefreshShellStatusBindings, dependencies: React.DependencyList) {
  const refreshStatus = useCallback(async () => {
    const {
      setStatus, authedRef, setAuthed, setUsername, setSetupStatus,
    } = read();
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      const data = (await res.json()) as StatusPayload;
      setStatus(data);
      authedRef.current = data.authenticated;
      setAuthed(data.authenticated);
      if (data.authenticated && data.username?.trim()) {
        setUsername(data.username.trim());
      }
      if (data.setup) {
        setSetupStatus({ needed: Boolean(data.setup.needed), hasUsers: Boolean(data.setup.hasUsers) });
      }
    } catch {
      // Keep an authenticated session during transient network failures.
      if (authedRef.current !== true) {
        authedRef.current = false;
        setAuthed(false);
      }
    }
  }, dependencies);
  return refreshStatus;
}

type UseLoadAccountMemoriesBindings = {
  setMemories: React.Dispatch<React.SetStateAction<import("@/features/agents/memories-panel").MemoryItem[]>>;
};
export function useLoadAccountMemories(read: () => UseLoadAccountMemoriesBindings, dependencies: React.DependencyList) {
  const loadMemories = useCallback(async () => {
    const {
      setMemories,
    } = read();
    const res = await fetch("/api/memories", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { memories: MemoryItem[] };
    setMemories(data.memories);
  }, dependencies);
  return loadMemories;
}
