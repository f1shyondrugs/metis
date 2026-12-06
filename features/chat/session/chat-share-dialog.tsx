"use client";
import { ShareLinkControls } from "@/features/sharing/share-link-controls";
import { PublicShareUrlHint } from "@/shared/sharing/public-base-url-view";
import { chatShareUrl } from "@/shared/sharing/public-base-url";
import { LoaderCircle, Share2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { cn } from "@/shared/ui/utils";
import { SHARE_CONTENT_OPTIONS } from "@/features/chat/session/share-content-options";

type ChatShareDialogProps = {
  state: {
    shareOpen: boolean;
    shareData: import("@/shared/contracts/chat-client").ChatShareSettings | null;
    sharePanelTab: "link" | "content";
    shareBusy: boolean;
    publicBaseUrl: import("@/shared/sharing/public-base-url").PublicBaseUrl;
    shareError: string;
    shareDraft: (import("@/server/chats/chat-share-defaults").ChatShareDraft & { chatId: string; }) | null;
    activeChatId: string | null;
    excludedDraftNotes: string[];
  };
  actions: {
    setShareOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setSharePanelTab: React.Dispatch<React.SetStateAction<"link" | "content">>;
    toggleShareContent: (key: "thinking" | "attachments" | "tools" | "suggestions" | "sources" | "workspaces") => void;
    updateShare: (patch: { active?: boolean | undefined; password?: string | null | undefined; content?: { attachments?: boolean | undefined; thinking?: boolean | undefined; tools?: boolean | undefined; suggestions?: boolean | undefined; sources?: boolean | undefined; workspaces?: boolean | undefined; } | undefined; noteArtifact?: import("@/server/chats/chat-share-note-artifacts").ChatShareNoteChange | undefined; initialNotes?: import("@/server/chats/chat-share-note-artifacts").ChatShareNoteSelection[] | undefined; }) => Promise<boolean>;
    setShareDraft: React.Dispatch<React.SetStateAction<(import("@/server/chats/chat-share-defaults").ChatShareDraft & { chatId: string; }) | null>>;
    setExcludedDraftNotes: React.Dispatch<React.SetStateAction<string[]>>;
    openShareDialog: () => Promise<void>;
  };
  refs: {
    activeChatIdRef: React.RefObject<string | null>;
  };
};

export function ChatShareDialog({ state, actions, refs }: ChatShareDialogProps) {
  const {
    shareOpen, shareData, sharePanelTab, shareBusy, publicBaseUrl, shareError, shareDraft, activeChatId,
    excludedDraftNotes,
  } = state;
  const {
    setShareOpen, setSharePanelTab, toggleShareContent, updateShare, setShareDraft,
    setExcludedDraftNotes, openShareDialog,
  } = actions;
  const {
    activeChatIdRef,
  } = refs;
  return (
      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Share2 className="size-4 text-primary" />
              Share chat
            </DialogTitle>
          </DialogHeader>
          {shareData ? <div className="grid grid-cols-2 rounded-lg bg-muted/60 p-1">
            {([
              ["link", "Link"],
              ["content", "Shared content"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors",
                  sharePanelTab === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setSharePanelTab(value)}
              >
                {label}
              </button>
            ))}
          </div> : null}
          {shareData ? (
            <div className="space-y-4">
              {sharePanelTab === "content" ? (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">User and agent messages are always shared. Choose which additional features visitors can see.</p>
                  {SHARE_CONTENT_OPTIONS.map(([key, title, description]) => {
                    const enabled = shareData.content?.[key] ?? (key === "attachments");
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={shareBusy}
                        aria-pressed={enabled}
                        onClick={() => toggleShareContent(key)}
                        className="flex w-full items-center justify-between gap-3 rounded-lg border border-border/60 p-3 text-left transition-colors hover:bg-muted/50 disabled:opacity-60"
                      >
                        <span>
                          <span className="block text-sm font-medium">{title}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>
                        </span>
                        <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", enabled ? "bg-primary" : "bg-muted-foreground/30")}>
                          <span className={cn("absolute top-0.5 size-4 rounded-full bg-background transition-transform", enabled ? "translate-x-4" : "translate-x-0.5")} />
                        </span>
                      </button>
                    );
                  })}
                  {shareData.noteArtifacts ? (
                    <section aria-label="Notes in this share" className="space-y-2 border-t border-border/60 pt-3">
                      <h3 className="text-sm font-medium">Shared notes</h3>
                      <p className="text-xs text-muted-foreground">Choose pinned personal notes to share as text. Edits stay private until you share the new version. Use Remove to stop sharing a note. Files and subpages are never included.</p>
                      {shareData.noteArtifacts.length === 0
                        ? <p className="text-xs text-muted-foreground">Pin a personal text note to this chat to choose it here.</p>
                        : shareData.noteArtifacts.map(note => (
                          <div key={note.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 p-3">
                            <div className="min-w-0">
                              <p className="break-words text-sm font-medium">{note.title}</p>
                              <p className="text-xs text-muted-foreground">{note.state === "shared" ? "Included when the link is active" : note.state === "changed" ? "Hidden after a change" : note.state === "unavailable" ? "Unavailable and not visible to visitors" : "Not shared"}</p>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {(note.state === "not-shared" || note.state === "changed") && (
                                <Button type="button" variant="outline" size="sm" disabled={shareBusy}
                                  aria-label={note.state === "changed" ? "Share current version of " + note.title : "Share " + note.title}
                                  onClick={() => void updateShare({ noteArtifact: { shareId: shareData.id, id: note.id, publish: true, expectedRevision: note.revision } })}>
                                  {note.state === "changed" ? "Share current version" : "Share note"}
                                </Button>
                              )}
                              {note.state !== "not-shared" && (
                                <Button type="button" variant="outline" size="sm" disabled={shareBusy} aria-label={"Remove " + note.title + " from share"}
                                  onClick={() => void updateShare({ noteArtifact: { shareId: shareData.id, id: note.id, publish: false } })}>Remove</Button>
                              )}
                            </div>
                          </div>
                        ))}
                    </section>
                  ) : null}
                </div>
              ) : (
                <ShareLinkControls
                  url={chatShareUrl(publicBaseUrl, shareData.id)}
                  active={shareData.active}
                  passwordProtected={shareData.passwordProtected}
                  busy={shareBusy}
                  onUpdate={updateShare}
                />
              )}
            </div>
          ) : shareBusy ? (
            <p role="status" className="flex items-center gap-2 py-5 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Loading sharing settings…</p>
          ) : !shareError && shareDraft && shareDraft.chatId === activeChatId ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">Anyone with the link can see the messages and the checked items. Nothing is shared until you create the link.</p>
              <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <legend className="mb-2 text-sm font-medium">Include in this link</legend>
                {SHARE_CONTENT_OPTIONS.map(([key, title]) => (
                  <label key={key} className="flex min-h-9 items-center gap-2 rounded-md border border-border/60 px-2.5 text-sm">
                    <input type="checkbox" checked={shareDraft.content[key]} onChange={event => {
                      const checked = event.target.checked;
                      setShareDraft(current => current && { ...current, content: { ...current.content, [key]: checked } });
                    }} />
                    <span>{title}</span>
                  </label>
                ))}
              </fieldset>
              {shareDraft.notes.length > 0 ? (
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-sm font-medium">Pinned notes</legend>
                  <p className="text-xs text-muted-foreground">Shares the listed versions as text only. Later edits, files and subpages stay private.</p>
                  {shareDraft.notes.map(note => (
                    <label key={note.id} className="flex min-h-9 items-center gap-2 rounded-md border border-border/60 px-2.5 text-sm">
                      <input type="checkbox" checked={!excludedDraftNotes.includes(note.id)} onChange={event => {
                        const checked = event.target.checked;
                        setExcludedDraftNotes(current => checked ? current.filter(id => id !== note.id) : [...current, note.id]);
                      }} />
                      <span className="min-w-0 break-words">{note.title}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {publicBaseUrl.state !== "configured" ? <PublicShareUrlHint /> : null}
              <Button className="w-full" onClick={() => {
                if (shareDraft.chatId !== activeChatIdRef.current) return;
                void updateShare({
                  active: true,
                  content: shareDraft.content,
                  initialNotes: shareDraft.notes.filter(note => !excludedDraftNotes.includes(note.id)).map(({ id, revision }) => ({ id, revision })),
                });
              }}>Create share link</Button>
            </div>
          ) : null}
          {shareError ? <div role="alert" className="space-y-2 text-sm text-destructive"><p>{shareError}</p>{!shareData ? <Button variant="outline" size="sm" disabled={shareBusy} onClick={() => void openShareDialog()}>Retry</Button> : null}</div> : null}
        </DialogContent>
      </Dialog>
  );
}
