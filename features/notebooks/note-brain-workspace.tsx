"use client";

import { useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { Brain, ChevronDown, ChevronRight, FileText, Loader2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/utils";
import { BRAIN_MARKDOWN_MAX, brainPageHref, type BrainDocument, type BrainIndex } from "@/shared/contracts/note-brain";

const Editor = dynamic(() => import("@/shared/editor/block-editor").then(module => module.NotesBlockEditor), {
  ssr: false,
  loading: () => <p role="status" className="text-sm text-muted-foreground">Opening editor…</p>,
});

async function request<T>(query = "", init?: RequestInit): Promise<T> {
  const response = await fetch("/api/note-brain" + query, { ...init, cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "Could not open Note Brain.");
  }
  return response.json();
}

function BrainGraph({ index, openPage, selectBranch }: { index: BrainIndex; openPage: (id: string) => void; selectBranch: (id: string | null) => void }) {
  // Keep the overview readable with many pages. The branch list contains every
  // authorized page, including ones not drawn in the overview.
  const branches = index.branches.slice(0, 9);
  const center = { x: 460, y: 272 };
  const branchNodes = branches.map((branch, number) => {
    const angle = number === 0 ? -Math.PI / 2 : -Math.PI / 2 + number * Math.PI * 2 / branches.length;
    return {
      ...branch,
      x: center.x + Math.cos(angle) * 225,
      y: center.y + Math.sin(angle) * 147,
      pageNodes: branch.pages.slice(0, 6).map((page, offset, visible) => {
        const spread = (offset - (visible.length - 1) / 2) * 30;
        return { ...page, x: center.x + Math.cos(angle) * 318 - Math.sin(angle) * spread,
          y: center.y + Math.sin(angle) * 208 + Math.cos(angle) * spread };
      }),
    };
  });
  const points = new Map(branchNodes.flatMap(branch => branch.pageNodes.map(page => [page.id, page] as const)));
  return <div className="my-auto w-full min-w-0 overflow-hidden">
    <svg viewBox="105 30 710 486" role="group" aria-label="Note Brain connection graph" className="mx-auto block h-auto w-full max-w-[780px] text-muted-foreground">
      <g fill="none" stroke="currentColor" aria-hidden="true">
        {branchNodes.map(branch => <path key={branch.projectId || "global"} opacity=".4" d={`M${center.x},${center.y} L${branch.x},${branch.y}`} />)}
        {branchNodes.flatMap(branch => branch.pageNodes.map(page => <line key={page.id} x1={branch.x} y1={branch.y} x2={page.x} y2={page.y} opacity=".35" />))}
        {index.edges.flatMap(({from,to}) => {
          const a = points.get(from), b = points.get(to);
          return a && b ? [<line key={from + ":" + to} x1={a.x} y1={a.y} x2={b.x} y2={b.y} opacity=".45" strokeDasharray="3 5" />] : [];
        })}
      </g>
      <g aria-hidden="true" className="text-foreground">
        <circle cx={center.x} cy={center.y} r="33" fill="var(--background)" stroke="currentColor" />
        <Brain x={center.x - 14} y={center.y - 14} width={28} height={28} />
        <text x={center.x} y={center.y + 52} fill="currentColor" textAnchor="middle" fontSize="24">Note Brain</text>
      </g>
      {branchNodes.map(branch => <g key={branch.projectId || "global"}>
        <a href="#note-brain-tree" aria-label={branch.name + " pages"} className="group outline-none hover:text-foreground focus-visible:text-foreground" onClick={event => {
          event.preventDefault(); selectBranch(branch.projectId);
        }}>
          <circle cx={branch.x} cy={branch.y} r="15" fill="var(--background)" stroke="currentColor" className="group-focus-visible:stroke-[3]" />
          <circle cx={branch.x} cy={branch.y} r="4" fill="currentColor" />
          <text x={branch.x} y={branch.y + (branch.y > center.y ? -26 : 34)} fill="currentColor" textAnchor="middle" fontSize="22">
            {branch.name.length > 18 ? branch.name.slice(0, 17) + "…" : branch.name}
          </text>
        </a>
        {branch.pageNodes.map(page => <a key={page.id} href={brainPageHref(page.id)} aria-label={page.title}
          className="group outline-none hover:text-foreground focus-visible:text-foreground" onClick={event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault(); openPage(page.id);
          }}>
          <title>{page.title}</title>
          <circle cx={page.x} cy={page.y} r="13" fill="transparent" className="group-focus-visible:stroke-current" />
          <circle cx={page.x} cy={page.y} r="5" fill="currentColor" />
        </a>)}
      </g>)}
    </svg>
  </div>;
}

export function useNoteBrain(pageId: string | null | undefined, context: string | null, onDirty: (dirty: boolean) => void) {
  const active = pageId !== undefined;
  const [index, setIndex] = useState<BrainIndex | null>(null);
  const [page, setPage] = useState<BrainDocument | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [indexError, setIndexError] = useState("");
  const [pageError, setPageError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [indexVersion, setIndexVersion] = useState(0);
  const [pageVersion, setPageVersion] = useState(0);
  const currentPage = page && page.id === pageId ? page : null;
  const dirty = Boolean(currentPage && currentPage.markdown !== markdown);
  const canEdit = currentPage !== null && currentPage.projectId === context;

  useEffect(() => {
    onDirty(active && (dirty || saving));
    if (!active || !(dirty || saving)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active, dirty, saving, onDirty]);

  useEffect(() => {
    if (!active) {
      setIndex(null);
      setIndexError("");
      return;
    }
    const controller = new AbortController();
    setIndexError("");
    void request<BrainIndex>("", { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setIndex(data);
    }, error => {
      if (!controller.signal.aborted) { setIndex(null); setIndexError(error.message); }
    });
    return () => controller.abort();
  }, [active, indexVersion]);

  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setMarkdown("");
    setPageError("");
    setSaveError("");
    setSaved(false);
    if (!pageId) return;
    void request<{ page: BrainDocument }>("?id=" + encodeURIComponent(pageId), { signal: controller.signal }).then(({page}) => {
      if (!controller.signal.aborted) { setPage(page); setMarkdown(page.markdown); }
    }, error => { if (!controller.signal.aborted) setPageError(error.message); });
    return () => controller.abort();
  }, [pageId, pageVersion]);

  async function save() {
    if (!currentPage || !canEdit || !dirty || saving || !markdown.trim()) return;
    setSaving(true); setSaveError(""); setSaved(false);
    try {
      const result = await request<{page: BrainDocument}>("", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: currentPage.id, context, revision: currentPage.revision, markdown }),
      });
      setPage(result.page); setMarkdown(result.page.markdown); setSaved(true);
      setIndexVersion(n => n + 1);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save this page.");
    } finally { setSaving(false); }
  }
  return {
    index, indexError, pageError, currentPage, markdown, saveError, saved, saving, dirty, canEdit,
    retryIndex: () => setIndexVersion(n => n + 1),
    retryPage: () => setPageVersion(n => n + 1),
    changeMarkdown: (value: string) => { setMarkdown(value); setSaved(false); },
    reset: () => { if (currentPage) { setMarkdown(currentPage.markdown); setSaveError(""); } },
    save,
  };
}

type BrainState = ReturnType<typeof useNoteBrain>;

export function NoteBrainTree({ state, pageId, branchId, query, onBranch, onPage, branchIcon, locked }: {
  state: BrainState; pageId: string | null; branchId: string | null | undefined; query: string;
  onBranch: (id: string | null | undefined) => void; onPage: (id: string) => void;
  branchIcon: (id: string | null) => ReactNode; locked: boolean;
}) {
  const term = query.trim().toLowerCase();
  const branches = state.index?.branches.flatMap(branch => {
    if (!term || branch.name.toLowerCase().includes(term)) return [branch];
    const pages = branch.pages.filter(node => node.title.toLowerCase().includes(term));
    return pages.length ? [{ ...branch, pages }] : [];
  });
  return <div id="note-brain-tree" className="min-h-0 flex-1 overflow-auto px-2 pb-3" role="tree" aria-label="Note Brain file tree">
    {state.indexError ? <div className="px-3 py-5 text-xs" role="alert">
      {state.indexError} <Button size="sm" variant="ghost" onClick={state.retryIndex}>Retry</Button>
    </div> : !branches ? <div role="status" className="flex items-center gap-2 px-3 py-5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Loading Note Brain…</div>
      : !branches.length ? <p className="px-3 py-5 text-xs text-muted-foreground">No pages match your search.</p>
      : branches.map(branch => {
        const expanded = !!term || branchId === branch.projectId;
        return <div key={branch.projectId || "global"} role="treeitem" aria-expanded={expanded}>
          <button type="button" className={cn("mt-1 flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm focus-visible:outline-ring",
            expanded ? "font-medium text-foreground" : "text-muted-foreground hover:bg-muted/50")}
            aria-label={(expanded ? "Collapse " : "Expand ") + branch.name} aria-expanded={expanded} disabled={!!term}
            onClick={() => onBranch(expanded ? undefined : branch.projectId)}>
            {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
            {branchIcon(branch.projectId)}<span className="truncate">{branch.name}</span>
          </button>
          {expanded && <div role="group" className="ml-3 border-l border-border/60 pl-1">
            {branch.pages.length ? branch.pages.map(node => <div key={node.id} role="treeitem" aria-selected={node.id === pageId}>
              <button type="button" disabled={locked} onClick={() => onPage(node.id)}
                className={cn("flex min-h-10 w-full min-w-0 items-center gap-2 rounded-md py-2 pl-7 pr-2 text-left text-sm hover:bg-muted/70 focus-visible:outline-ring disabled:opacity-70",
                  node.id === pageId && "bg-muted text-foreground")}>
                <FileText className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{node.title}</span>
              </button>
            </div>) : <p className="px-3 py-5 text-xs text-muted-foreground">No saved knowledge yet.</p>}
          </div>}
        </div>;
      })}
  </div>;
}

export function NoteBrainActions({ state, onContext, branchName }: {
  state: BrainState; onContext: (projectId: string | null) => void; branchName: (id: string | null) => string;
}) {
  const { currentPage, canEdit, saved, dirty, saving, markdown } = state;
  if (!currentPage) return null;
  if (!canEdit) return <Button size="sm" variant="outline" className="max-w-[46%] min-w-0" onClick={() => onContext(currentPage.projectId)}>
    <span className="truncate">Switch to {branchName(currentPage.projectId)}</span>
  </Button>;
  return <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
    {saved && <span role="status" className="text-xs text-muted-foreground">Saved</span>}
    {dirty && <Button variant="ghost" size="sm" disabled={saving} onClick={state.reset}>Reset edits</Button>}
    <Button size="sm" disabled={!dirty || saving || !markdown.trim()} onClick={() => void state.save()}>{saving ? "Saving…" : "Save"}</Button>
  </div>;
}

export function NoteBrainContent({ pageId, state, onPage, onBranch }: {
  pageId: string | null; state: BrainState; onPage: (id: string) => void; onBranch: (id: string | null) => void;
}) {
  const { currentPage, index, markdown, saveError, canEdit, saving } = state;
  if (pageId) return <section aria-label="Note Brain page" className="min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto max-w-[920px] px-5 py-7 sm:px-10">
      {state.pageError ? <ErrorView message={state.pageError} retry={state.retryPage} />
        : currentPage ? <>
          <h1 className="mb-4 break-words text-xl font-semibold">{currentPage.title}</h1>
          {saveError && <p role="alert" className="mb-4 text-sm text-destructive">{saveError}</p>}
          <Editor key={currentPage.id} editorId={`note-brain:${currentPage.id}`} aria-label="Note Brain Markdown" value={markdown}
            onChange={state.changeMarkdown} maxLength={Math.max(BRAIN_MARKDOWN_MAX, currentPage.markdown.length)}
            initialMode="source" hideAttachmentButton readOnly={!canEdit} disabled={saving} />
        </> : <LoadingView />}
    </div>
  </section>;
  return <section aria-label="Note Brain overview" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 sm:px-6">
    {state.indexError ? <ErrorView message={state.indexError} retry={state.retryIndex} />
      : !index ? <LoadingView />
      : <BrainGraph index={index} openPage={onPage} selectBranch={onBranch} />}
  </section>;
}
function LoadingView() {
  return <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading Note Brain…</p>;
}
function ErrorView({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex items-center gap-3 py-5 text-sm"><span>{message}</span><Button variant="outline" size="sm" onClick={retry}>Retry</Button></div>;
}
