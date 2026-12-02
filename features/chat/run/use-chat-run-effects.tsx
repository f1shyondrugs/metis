"use client";
import { useEffect } from "react";
import { toast } from "sonner";
import { isChildRunLive } from "@/shared/contracts/subagent-bar";

type UseClearOldSubagentViewBindings = {
  setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
};
export function useClearOldSubagentView(read: () => UseClearOldSubagentViewBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setActiveSubagent,
    } = read();
    setActiveSubagent(null);
  }, dependencies);
}

type UseReadInterruptedRunBindings = {
  activeChatId: string | null;
  activeChatIncognito: boolean;
  setRecoveryStatus: React.Dispatch<React.SetStateAction<"restored" | "needs_attention" | "not_available" | null>>;
  setRecoveryJobId: React.Dispatch<React.SetStateAction<string | null>>;
  setRecoveryCanResume: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useReadInterruptedRun(read: () => UseReadInterruptedRunBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, activeChatIncognito, setRecoveryStatus, setRecoveryJobId, setRecoveryCanResume,
    } = read();
    if (!activeChatId || activeChatIncognito) {
      setRecoveryStatus(null);
      setRecoveryJobId(null);
      setRecoveryCanResume(false);
      return;
    }
    let disposed = false;
    void fetch(`/api/recovery?chatId=${encodeURIComponent(activeChatId)}`, { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load the session recovery state.");
        return response.json();
      })
      .then((body: { snapshot?: { availability?: "available" | "restored" | "needs_attention" | "not_available"; runStatus?: string; resumeMarker?: { jobId?: string; safe?: boolean } } | null } | null) => {
        if (disposed) return;
        const snapshot = body?.snapshot;
        if (!snapshot || snapshot.availability !== "needs_attention") {
          setRecoveryStatus(null);
          setRecoveryJobId(null);
          setRecoveryCanResume(false);
          return;
        }
        setRecoveryStatus("needs_attention");
        setRecoveryJobId(snapshot.resumeMarker?.jobId || null);
        setRecoveryCanResume(snapshot.resumeMarker?.safe === true);
      })
      .catch(() => {
        if (!disposed) {
          setRecoveryStatus(null);
        }
      });
    return () => {
      disposed = true;
    };
  }, dependencies);
}

type UsePollSubagentRunsBindings = {
  childChatIds: string;
  setChildRunByChatId: React.Dispatch<React.SetStateAction<Record<string, string>>>;
};
export function usePollSubagentRuns(read: () => UsePollSubagentRunsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      childChatIds, setChildRunByChatId,
    } = read();
    const ids = childChatIds ? childChatIds.split(",") : [];
    if (!ids.length) return;
    const controller=new AbortController();
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        timer = window.setTimeout(() => void poll(), 2000);
        return;
      }
      const updates: Record<string, string> = {};
      try{
        for(let start=0;start<ids.length;start+=50){
          const batch=ids.slice(start,start+50);
          const response=await fetch("/api/chats/status?ids="+encodeURIComponent(batch.join(",")),{cache:"no-store",signal:controller.signal});
          if(!response.ok)throw new Error("Subagent status unavailable");
          const data=await response.json() as {statuses?:Record<string,string>};
          Object.assign(updates,data.statuses);
        }
      }catch{
        if(!cancelled)timer=window.setTimeout(()=>void poll(),5000);
        return;
      }
      if (cancelled) return;
      if (Object.keys(updates).length) {
        setChildRunByChatId((current) => ({ ...current, ...updates }));
      }
      const live = ids.some((id) => isChildRunLive(updates[id]));
      if (live || ids.some((id) => !updates[id])) {
        timer = window.setTimeout(() => void poll(), 2000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) window.clearTimeout(timer);
    };
  }, dependencies);
}

type UseOpenLinkedSubagentBindings = {
  subagentOutputs: { sourceMessageCreatedAt: string | undefined; sourceMessageIsLatestAssistant: boolean; type: "tool"; id: string; name: string; status: string; questionResolved?: boolean | undefined; phase?: "preparing" | "executing" | undefined; inputChars?: number | undefined; detail?: string | undefined; kind?: "compaction" | "canvas" | "plan" | "browser" | "memory" | "note" | "automation" | "subagent" | "edit" | "read" | "shell" | "mcp" | "todo" | "other" | undefined; source?: "browser" | "mcp" | "native" | undefined; path?: string | undefined; editedFile?: import("@/features/chat/transcript/edited-files").EditedFile | null | undefined; input?: string | undefined; result?: string | undefined; research?: import("@/features/chat/transcript/research-progress").ResearchProgress | undefined; researchToolName?: string | undefined; resultUrl?: string | undefined; inputUrl?: string | undefined; todos?: { id?: string | undefined; content: string; status?: string | undefined; }[] | undefined; subagent?: { agentId?: string | undefined; chatId?: string | undefined; title?: string | undefined; mode?: string | undefined; model?: string | undefined; prompt?: string | undefined; thinking?: string | undefined; messages?: { role: string; text: string; timestamp?: string | undefined; }[] | undefined; tools?: import("@/server/db/store").ToolPart[] | undefined; } | undefined; diff?: { before?: string | undefined; after?: string | undefined; additions?: number | undefined; deletions?: number | undefined; } | undefined; }[];
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
};
export function useOpenLinkedSubagent(read: () => UseOpenLinkedSubagentBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      subagentOutputs, setMobileNavOpen, setActiveSubagent,
    } = read();
    const openSubagent = (event: Event) => {
      const rawReference = (event as CustomEvent<string>).detail?.trim();
      if (!rawReference) return;
      let reference = rawReference;
      try {
        reference = decodeURIComponent(rawReference);
      } catch {
        // Keep the raw reference when it is not URI encoded.
      }
      const target = subagentOutputs.find((tool) =>
        tool.id === reference ||
        tool.subagent?.agentId === reference ||
        tool.subagent?.title?.trim().toLocaleLowerCase() === reference.toLocaleLowerCase(),
      );
      if (target) {
        setMobileNavOpen(false);
        setActiveSubagent({ ...target });
      }
      else toast.info("Referenced subagent is not available in this chat");
    };
    window.addEventListener("ai-chat:open-subagent", openSubagent);
    return () => window.removeEventListener("ai-chat:open-subagent", openSubagent);
  }, dependencies);
}
