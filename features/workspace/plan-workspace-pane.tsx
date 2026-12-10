"use client";
import { WorkspaceExportMenu } from "@/features/workspace/workspace-export-menu";
import { DocumentConvertItems } from "@/features/workspace/document-conversion";
import { NotesSpellcheckMenu } from "@/shared/editor/spellcheck-menu";
import { workspaceContentMaxLength } from "@/shared/contracts/workspace-limits";
import { RunStatus } from "@/features/chat/run/run-status";
import { Copy, ChevronDown, Bot, MoreHorizontal, Square } from "lucide-react";
import { EditableMarkdown } from "@/shared/editor/editable-markdown";
import { planLooksParallelizable } from "@/shared/contracts/modes";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { cn } from "@/shared/ui/utils";

type PlanWorkspacePaneProps = {
  state: {
    busy: boolean;
    reverting: boolean;
    activeWorkspace: import("@/server/db/types").WorkspaceItem;
    runningSubagents: { sourceMessageCreatedAt: string | undefined; sourceMessageIsLatestAssistant: boolean; type: "tool"; id: string; name: string; status: string; questionResolved?: boolean | undefined; phase?: "preparing" | "executing" | undefined; inputChars?: number | undefined; detail?: string | undefined; kind?: "compaction" | "canvas" | "plan" | "browser" | "memory" | "note" | "automation" | "subagent" | "edit" | "read" | "shell" | "mcp" | "todo" | "other" | undefined; source?: "browser" | "mcp" | "native" | undefined; path?: string | undefined; editedFile?: import("@/features/chat/transcript/edited-files").EditedFile | null | undefined; input?: string | undefined; result?: string | undefined; research?: import("@/features/chat/transcript/research-progress").ResearchProgress | undefined; researchToolName?: string | undefined; resultUrl?: string | undefined; inputUrl?: string | undefined; todos?: { id?: string | undefined; content: string; status?: string | undefined; }[] | undefined; subagent?: { agentId?: string | undefined; chatId?: string | undefined; title?: string | undefined; mode?: string | undefined; model?: string | undefined; prompt?: string | undefined; thinking?: string | undefined; messages?: { role: string; text: string; timestamp?: string | undefined; }[] | undefined; tools?: import("@/server/db/types").ToolPart[] | undefined; } | undefined; diff?: { before?: string | undefined; after?: string | undefined; additions?: number | undefined; deletions?: number | undefined; } | undefined; }[];
    selectedSubagent: import("@/features/chat/transcript/tool-call-chip").ToolCallData | null;
    childRunByChatId: Record<string, string>;
    cancellingSubagent: boolean;
    workspaceSpellcheck: "auto" | "off" | "de-DE" | "en-US" | "en-GB" | "fr-FR" | "es-ES" | "it-IT" | "nl-NL" | "pl-PL";
    activeChatId: string | null;
    workspaces: import("@/server/db/types").WorkspaceItem[];
  };
  actions: {
    buildPlan: (plan: { title: string; content: string; workspaceLink?: string | undefined; }, options?: { multiAgent?: boolean | undefined; }) => Promise<void>;
    setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
    cancelSubagent: (target?: import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null) => Promise<void>;
    updateWorkspaceDraft: (workspaceId: string, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch) => void;
    copyWorkspaceRaw: (workspace: import("@/server/db/types").WorkspaceItem) => Promise<void>;
    setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
    setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
    setWorkspaceSpellcheck: (next: "auto" | "off" | "de-DE" | "en-US" | "en-GB" | "fr-FR" | "es-ES" | "it-IT" | "nl-NL" | "pl-PL") => void;
    chooseWorkspaceConversion: (workspace: import("@/server/db/types").WorkspaceItem, target: import("@/shared/contracts/document-conversion-types").DocumentKind) => void;
    focusWorkspaceTitle: (workspace: import("@/server/db/types").WorkspaceItem) => void;
    duplicateWorkspace: (workspace: import("@/server/db/types").WorkspaceItem) => void;
    deleteWorkspace: (workspace: import("@/server/db/types").WorkspaceItem) => void;
  };
};

export function PlanWorkspacePane({ state, actions }: PlanWorkspacePaneProps) {
  const {
    busy, reverting, activeWorkspace, runningSubagents, selectedSubagent, childRunByChatId,
    cancellingSubagent, workspaceSpellcheck, activeChatId, workspaces,
  } = state;
  const {
    buildPlan, setActiveSubagent, cancelSubagent, updateWorkspaceDraft, copyWorkspaceRaw,
    setActiveWorkspaceId, setWorkspaceTab, setWorkspaceSpellcheck, chooseWorkspaceConversion,
    focusWorkspaceTitle, duplicateWorkspace, deleteWorkspace,
  } = actions;
  return (
              <>
                <div className="flex flex-wrap items-center justify-end gap-1">
                  <Button
                    type="button"
                    size="xs"
                    className="ml-auto"
                    disabled={busy || reverting}
                    onClick={() => buildPlan({
                      title: activeWorkspace.name,
                      content: activeWorkspace.content,
                      workspaceLink: `workspace://plan/${activeWorkspace.id}`,
                    })}
                  >
                    {busy || reverting ? "Agent running…" : "Build"}
                  </Button>
                  {planLooksParallelizable(activeWorkspace.content) ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busy || reverting}
                      title="Split independent work across parallel subagents"
                      onClick={() => buildPlan({
                        title: activeWorkspace.name,
                        content: activeWorkspace.content,
                        workspaceLink: `workspace://plan/${activeWorkspace.id}`,
                      }, { multiAgent: true })}
                    >
                      {busy || reverting ? "Agent running…" : "Build in parallel"}
                    </Button>
                  ) : null}
                </div>
                {runningSubagents.length > 0 ? (
                  <section className="shrink-0 rounded-lg border border-border/60 bg-muted/20">
                    <div className="flex items-center gap-2 px-2.5 py-2 text-xs">
                      <Bot className="size-3.5 text-muted-foreground" />
                      <span className="font-medium text-foreground/80">Subagents</span>
                      <span className="text-muted-foreground/70">
                        {runningSubagents.length} running
                      </span>
                    </div>
                    <div className="border-t border-border/50 px-2 py-1">
                      {runningSubagents.map((tool) => (
                        <div
                          key={tool.id}
                          className={cn(
                            "flex w-full min-w-0 items-center gap-1 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted/40",
                            selectedSubagent?.id === tool.id && "bg-muted/60",
                          )}
                        >
                          <button
                            type="button"
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            onClick={() => setActiveSubagent(tool)}
                          >
                            <RunStatus status={childRunByChatId[tool.subagent?.chatId || ""] || tool.status} iconOnly className="text-xs text-muted-foreground" />
                            <span className="min-w-0 flex-1 truncate">
                              {tool.subagent?.title || tool.subagent?.prompt || tool.name}
                            </span>
                            {tool.subagent?.model ? (
                              <span className="max-w-28 shrink-0 truncate text-[10px] text-muted-foreground/70">
                                {tool.subagent.model}
                              </span>
                            ) : null}
                          </button>
                          {tool.subagent?.chatId ? (
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              className="size-7 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={`Stop subagent ${tool.subagent.title || tool.name}`}
                              title="Stop subagent"
                              disabled={cancellingSubagent}
                              onClick={() => void cancelSubagent(tool)}
                            >
                              <Square className="size-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}
                <div className="flex min-h-0 flex-1 flex-col gap-2">
                  <div className="flex items-center gap-1">
                    <Input
                      value={activeWorkspace.name}
                      onChange={(event) => {
                        const name = event.target.value.slice(0, 200);
                        updateWorkspaceDraft(activeWorkspace.id, { name });
                      }}
                      spellCheck={workspaceSpellcheck!=="off"} lang={workspaceSpellcheck!=="auto"&&workspaceSpellcheck!=="off"?workspaceSpellcheck:undefined}
                      aria-label="Plan title"
                      placeholder="Plan title"
                      className="h-9 min-w-0 flex-1 border-transparent bg-transparent px-1 text-base font-semibold tracking-tight shadow-none hover:bg-muted/25 focus-visible:border-border/40 focus-visible:bg-muted/20"
                    />
                    <WorkspaceExportMenu chatId={activeChatId!} workspace={activeWorkspace} />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="size-8 shrink-0"
                      aria-label="Copy raw plan content"
                      title="Copy raw plan content"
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
                          aria-label="Choose plan"
                          title="Choose plan"
                        >
                          <ChevronDown className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-64">
                        {workspaces
                          .filter((item) => item.type === "plan")
                          .map((plan) => (
                            <DropdownMenuItem
                              key={plan.id}
                              onClick={() => {
                                setActiveWorkspaceId(plan.id);
                                setWorkspaceTab("plan");
                              }}
                            >
                              <span className="min-w-0 truncate">{plan.name}</span>
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" size="icon-sm" variant="ghost" className="size-8 shrink-0" aria-label="Plan actions">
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
                    aria-label="Plan content"
                    placeholder="Write the plan…"
                    className="rounded-xl border border-border/40 bg-card/35 px-4 py-4 text-sm leading-6 shadow-inner shadow-black/[0.025] focus-visible:bg-card/50"
                  />
                </div>
              </>
  );
}
