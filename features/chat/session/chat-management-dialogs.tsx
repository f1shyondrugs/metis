"use client";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";


type ChatManagementDialogsProps = {
  renameOpen: boolean;
  setRenameOpen: React.Dispatch<React.SetStateAction<boolean>>;
  renameValue: string;
  setRenameValue: React.Dispatch<React.SetStateAction<string>>;
  submitRename: () => Promise<void>;
  renameAgentTitleLocked: boolean;
  setRenameAgentTitleLocked: React.Dispatch<React.SetStateAction<boolean>>;
  deleteTarget: Pick<import("@/shared/contracts/chat-client").ChatIndexEntry, "id" | "title"> | null;
  deletingChat: boolean;
  setDeleteTarget: React.Dispatch<React.SetStateAction<Pick<import("@/shared/contracts/chat-client").ChatIndexEntry, "id" | "title"> | null>>;
  removeChat: (id: string) => Promise<void>;
};

export function ChatManagementDialogs({ renameOpen, setRenameOpen, renameValue, setRenameValue, submitRename, renameAgentTitleLocked, setRenameAgentTitleLocked, deleteTarget, deletingChat, setDeleteTarget, removeChat }: ChatManagementDialogsProps) {
  return (
    <>
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitRename();
              }
            }}
            autoFocus
          />
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={renameAgentTitleLocked}
              onChange={(event) => setRenameAgentTitleLocked(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span className="min-w-0">
              <span className="block font-medium text-foreground">Lock renaming for agent</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                Prevents the agent from changing this chat title.
              </span>
            </span>
          </label>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void submitRename()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deletingChat) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete chat?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Are you sure you want to delete{" "}
            <span className="font-medium text-foreground">{deleteTarget?.title || "this chat"}</span>?
            Its sub-chats will be deleted with it. You can restore deleted chats in Settings → Chats → Recently deleted. Incognito chats are permanently deleted.
          </p>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={deletingChat}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deletingChat || !deleteTarget}
              onClick={() => {
                if (deleteTarget) void removeChat(deleteTarget.id);
              }}
            >
              {deletingChat ? "Deleting…" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
