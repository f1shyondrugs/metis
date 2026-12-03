"use client";
import { WorkspaceExportMenu } from "@/features/workspace/workspace-export-menu";
import { DocumentConvertItems } from "@/features/workspace/document-conversion";
import { NotesSpellcheckMenu } from "@/shared/editor/spellcheck-menu";
import { workspaceContentMaxLength } from "@/shared/contracts/workspace-limits";
import { Copy, ChevronDown, MoreHorizontal } from "lucide-react";
import { EditableMarkdown } from "@/shared/editor/editable-markdown";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";


type CanvasWorkspacePaneProps = {
  state: {
    activeWorkspace: import("@/server/db/store").WorkspaceItem;
    workspaceSpellcheck: "auto" | "off" | "de-DE" | "en-US" | "en-GB" | "fr-FR" | "es-ES" | "it-IT" | "nl-NL" | "pl-PL";
    activeChatId: string | null;
    workspaces: import("@/server/db/store").WorkspaceItem[];
  };
  actions: {
    updateWorkspaceDraft: (workspaceId: string, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch) => void;
    copyWorkspaceRaw: (workspace: import("@/server/db/store").WorkspaceItem) => Promise<void>;
    setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
    setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
    setWorkspaceSpellcheck: (next: "auto" | "off" | "de-DE" | "en-US" | "en-GB" | "fr-FR" | "es-ES" | "it-IT" | "nl-NL" | "pl-PL") => void;
    chooseWorkspaceConversion: (workspace: import("@/server/db/store").WorkspaceItem, target: import("@/shared/contracts/document-conversion-types").DocumentKind) => void;
    focusWorkspaceTitle: (workspace: import("@/server/db/store").WorkspaceItem) => void;
    duplicateWorkspace: (workspace: import("@/server/db/store").WorkspaceItem) => void;
    deleteWorkspace: (workspace: import("@/server/db/store").WorkspaceItem) => void;
  };
};

export function CanvasWorkspacePane({ state, actions }: CanvasWorkspacePaneProps) {
  const {
    activeWorkspace, workspaceSpellcheck, activeChatId, workspaces,
  } = state;
  const {
    updateWorkspaceDraft, copyWorkspaceRaw, setActiveWorkspaceId, setWorkspaceTab,
    setWorkspaceSpellcheck, chooseWorkspaceConversion, focusWorkspaceTitle, duplicateWorkspace,
    deleteWorkspace,
  } = actions;
  return (
              <>
                <div className="flex min-h-0 flex-1 flex-col gap-2">
                  <div className="flex items-center gap-1">
                    <Input
                      value={activeWorkspace.name}
                      onChange={(event) => {
                        const name = event.target.value.slice(0, 200);
                        updateWorkspaceDraft(activeWorkspace.id, { name });
                      }}
                      spellCheck={workspaceSpellcheck!=="off"} lang={workspaceSpellcheck!=="auto"&&workspaceSpellcheck!=="off"?workspaceSpellcheck:undefined}
                      aria-label="Canvas title"
                      placeholder="Canvas title"
                      className="h-9 min-w-0 flex-1 border-transparent bg-transparent px-1 text-base font-semibold tracking-tight shadow-none hover:bg-muted/25 focus-visible:border-border/40 focus-visible:bg-muted/20"
                    />
                    <WorkspaceExportMenu chatId={activeChatId!} workspace={activeWorkspace} />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="size-8 shrink-0"
                      aria-label="Copy raw canvas content"
                      title="Copy raw canvas content"
                      onClick={() => void copyWorkspaceRaw(activeWorkspace)}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="size-8 shrink-0"
                          aria-label="Choose canvas"
                          title="Choose canvas"
                        >
                          <ChevronDown className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-64">
                        {workspaces
                          .filter((item) => item.type === "canvas")
                          .map((canvas) => (
                            <DropdownMenuItem
                              key={canvas.id}
                              onClick={() => {
                                setActiveWorkspaceId(canvas.id);
                                setWorkspaceTab("canvas");
                              }}
                            >
                              <span className="min-w-0 truncate">{canvas.name}</span>
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" size="icon-sm" variant="ghost" className="size-8 shrink-0" aria-label="Canvas actions">
                          <MoreHorizontal className="size-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <NotesSpellcheckMenu value={workspaceSpellcheck} onChange={setWorkspaceSpellcheck}/>
                        <DocumentConvertItems kind={activeWorkspace.type} onChoose={target=>chooseWorkspaceConversion(activeWorkspace,target)}/>
                        <DropdownMenuSeparator/>
                        <DropdownMenuItem onClick={() => focusWorkspaceTitle(activeWorkspace)}>Rename</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => duplicateWorkspace(activeWorkspace)}>Duplicate</DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => deleteWorkspace(activeWorkspace)}>Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <EditableMarkdown
                    key={activeWorkspace.id}
                    spellcheckChoice={workspaceSpellcheck}
                    workspace={{ id: activeWorkspace.id, chatId: activeChatId!, type: activeWorkspace.type, idempotencyKey: activeWorkspace.idempotencyKey }}
                    value={activeWorkspace.content}
                    interactiveTasks
                    maxLength={workspaceContentMaxLength(activeWorkspace)}
                    onChange={(content) => updateWorkspaceDraft(activeWorkspace.id, { content })}
                    aria-label="Canvas content"
                    placeholder="Write notes, requirements, or a working draft…"
                    className="rounded-xl border border-border/40 bg-card/35 px-4 py-4 text-sm leading-6 shadow-inner shadow-black/[0.025] focus-visible:bg-card/50"
                  />
                </div>
              </>
  );
}
