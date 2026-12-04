"use client";
import { useEffect } from "react";
import { toast } from "sonner";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { AttachmentViewer } from "@/features/chat/composer/attachment-surfaces";
import { DiffViewer } from "@/features/chat/transcript/transcript-surfaces";
import { SubagentChatView } from "@/features/chat/transcript/active-tool-state";

type TranscriptDetailDialogsProps = {
  state: {
    activeDiff: import("@/features/chat/transcript/transcript-surfaces").ActiveDiff | null;
    activeRawTool: import("@/features/chat/transcript/active-tool-state").ActiveRawTool | null;
    activeAttachment: { attachment: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment; chatId?: string | undefined; } | null;
    selectedSubagent: import("@/features/chat/transcript/tool-call-chip").ToolCallData | null;
    authed: boolean | null;
    incognito: boolean;
    activeChatIncognito: boolean;
    activeChatId: string | null;
    status: import("@/features/account/account-shell-contract").StatusPayload | null;
    cancellingSubagent: boolean;
    desktopSidebarOpen: boolean;
    sidebarWidth: number;
  };
  actions: {
    setActiveDiff: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/transcript-surfaces").ActiveDiff | null>>;
    setActiveRawTool: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveRawTool | null>>;
    setActiveAttachment: React.Dispatch<React.SetStateAction<{ attachment: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment; chatId?: string | undefined; } | null>>;
    setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
    loadChat: (id: string, opts?: { skipNav?: boolean | undefined; forceReload?: boolean | undefined; } | undefined) => Promise<boolean>;
    cancelSubagent: (target?: import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null) => Promise<void>;
  };
  refs: {
    stateRef: React.RefObject<ChatSessionSnapshotState>;
  };
};

export function TranscriptDetailDialogs({ state, actions, refs }: TranscriptDetailDialogsProps) {
  const {
    activeDiff, activeRawTool, activeAttachment, selectedSubagent, authed, incognito,
    activeChatId, activeChatIncognito, desktopSidebarOpen, sidebarWidth,
  } = state;
  const {
    setActiveDiff, setActiveRawTool, setActiveAttachment, setActiveSubagent, loadChat,
  } = actions;
  const {
    stateRef,
  } = refs;
  const targetChatId = selectedSubagent?.subagent?.chatId;
  useEffect(() => {
    if (!targetChatId) return;
    // A managed Sub-chat is the real chat, not a second composer or transcript.
    setActiveSubagent(null);
    if (!authed || incognito || activeChatIncognito || stateRef.current.incognito || targetChatId === activeChatId) return;
    void loadChat(targetChatId).then(ok => { if (!ok) toast.error("Could not open this chat."); })
      .catch(() => toast.error("Could not open this chat."));
  }, [targetChatId, authed, incognito, activeChatIncognito, activeChatId, stateRef, loadChat, setActiveSubagent]);

  return (
    <>
      <Dialog open={Boolean(activeDiff)} onOpenChange={(open) => !open && setActiveDiff(null)}>
        <DialogContent className="h-[100dvh] max-h-none w-screen min-w-0 max-w-none overflow-x-hidden rounded-none p-4 sm:h-auto sm:max-h-[90vh] sm:max-w-3xl sm:rounded-xl sm:p-6">
          <DialogHeader>
            <DialogTitle>File diff</DialogTitle>
          </DialogHeader>
          {activeDiff ? <DiffViewer active={activeDiff} /> : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(activeRawTool)} onOpenChange={(open) => !open && setActiveRawTool(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl">
          <DialogHeader>
            <DialogTitle>Raw tool information</DialogTitle>
          </DialogHeader>
          {activeRawTool ? (
            <pre className="max-h-[70vh] overflow-auto rounded-lg bg-muted/30 p-3 font-mono text-xs leading-5">
              {JSON.stringify(activeRawTool, null, 2)}
            </pre>
          ) : null}
        </DialogContent>
      </Dialog>

      <AttachmentViewer active={activeAttachment} onOpenChange={(open) => !open && setActiveAttachment(null)} />

      {selectedSubagent && !targetChatId ? (
        <SubagentChatView
          key={selectedSubagent.subagent?.chatId || selectedSubagent.id}
          tool={selectedSubagent}
          onBack={() => setActiveSubagent(null)}
          sidebarWidth={desktopSidebarOpen ? sidebarWidth : 0}
        />
      ) : null}
    </>
  );
}
