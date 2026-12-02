"use client";
import { useCallback } from "react";
import type { ChatRuntime } from "@/shared/contracts/chat-client";


type UseMarkChatRunningBindings = {
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  setRunningChatIds: React.Dispatch<React.SetStateAction<string[]>>;
};
export function useMarkChatRunning(read: () => UseMarkChatRunningBindings, dependencies: React.DependencyList) {
  const markChatRunning = useCallback((id: string, runtime: ChatRuntime) => {
    const {
      runtimeRef, setRunningChatIds,
    } = read();
    runtimeRef.current.set(id, runtime);
    setRunningChatIds((current) => current.includes(id) ? current : [...current, id]);
  }, dependencies);
  return markChatRunning;
}

type UseClearChatRunningBindings = {
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  setRunningChatIds: React.Dispatch<React.SetStateAction<string[]>>;
};
export function useClearChatRunning(read: () => UseClearChatRunningBindings, dependencies: React.DependencyList) {
  const clearChatRunning = useCallback((id: string) => {
    const {
      runtimeRef, setRunningChatIds,
    } = read();
    runtimeRef.current.delete(id);
    setRunningChatIds((current) => current.filter((chatId) => chatId !== id));
  }, dependencies);
  return clearChatRunning;
}
