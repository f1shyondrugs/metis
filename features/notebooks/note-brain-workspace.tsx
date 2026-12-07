"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, Brain, FileText, GitBranch, Loader2, Search } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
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
  return <div className="min-w-0 overflow-x-auto rounded-lg border border-border">
    <svg viewBox="0 0 920 540" role="group" aria-label="Note Brain connection graph" className="mx-auto block w-full min-w-[540px] max-w-[980px] text-muted-foreground">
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
        <text x={center.x} y={center.y + 52} fill="currentColor" textAnchor="middle" fontSize="16">Note Brain</text>
      </g>
      {branchNodes.map(branch => <g key={branch.projectId || "global"}>
        <a href="#brain-branches" aria-label={branch.name + " pages"} className="outline-none hover:text-foreground focus-visible:text-foreground" onClick={event => {
          event.preventDefault(); selectBranch(branch.projectId);
        }}>
          <circle cx={branch.x} cy={branch.y} r="15" fill="var(--background)" stroke="currentColor" />
          <circle cx={branch.x} cy={branch.y} r="4" fill="currentColor" />
          <text x={branch.x} y={branch.y + (branch.y > center.y ? -26 : 34)} fill="currentColor" textAnchor="middle" fontSize="14">
            {branch.name.length > 23 ? branch.name.slice(0, 22) + "…" : branch.name}
          </text>
        </a>
        {branch.pageNodes.map(page => <a key={page.id} href={brainPageHref(page.id)} aria-label={page.title}
          className="outline-none hover:text-foreground focus-visible:text-foreground" onClick={event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault(); openPage(page.id);
          }}>
          <title>{page.title}</title>
          <circle cx={page.x} cy={page.y} r="13" fill="transparent" />
          <circle cx={page.x} cy={page.y} r="5" fill="currentColor" />
        </a>)}
      </g>)}
    </svg>
  </div>;
}

export function NoteBrainWorkspace({ pageId, context, onContext, onNavigate, onDirty }: {
  pageId: string | null; context: string | null; onContext: (projectId: string | null) => void;
  onNavigate: (id: string | null) => void; onDirty: (dirty: boolean) => void;
}) {
  const [index, setIndex] = useState<BrainIndex | null>(null);
  const [page, setPage] = useState<BrainDocument | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [query, setQuery] = useState("");
  const [branchId, setBranchId] = useState<string | null | undefined>();
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const pageMatches = !!page && page.id === pageId;
  const dirty = pageMatches && page.markdown !== markdown;
  const canEdit = pageMatches && page.projectId === context;

  useEffect(() => {
    onDirty(dirty || saving);
    const warn = (event: BeforeUnloadEvent) => { if (dirty || saving) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, saving, onDirty]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    setSaveError("");
    setSaved(false);
    if (pageId) {
      void request<{ page: BrainDocument }>("?id=" + encodeURIComponent(pageId), { signal: controller.signal }).then(({page}) => {
        if (!controller.signal.aborted) { setPage(page); setMarkdown(page.markdown); }
      }, error => { if (!controller.signal.aborted) setLoadError(error.message); });
    } else {
      void request<BrainIndex>("", { signal: controller.signal }).then(data => {
        if (!controller.signal.aborted) setIndex(data);
      }, error => { if (!controller.signal.aborted) setLoadError(error.message); });
    }
    return () => controller.abort();
  }, [pageId, version]);

  const branches = useMemo(() => index?.branches.filter(branch => branchId === undefined || branch.projectId === branchId)
    .map(branch => ({ ...branch, pages: branch.pages.filter(node => node.title.toLowerCase().includes(query.trim().toLowerCase())) })) || [], [index, branchId, query]);
  const branchName = (id: string | null) => id === null ? "Global" : index?.branches.find(branch => branch.projectId === id)?.name || "this project";

  async function save() {
    if (!page || !canEdit || !dirty || saving) return;
    setSaving(true); setSaveError(""); setSaved(false);
    try {
      const result = await request<{page: BrainDocument}>("", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: page.id, context, revision: page.revision, markdown }),
      });
      setPage(result.page); setMarkdown(result.page.markdown); setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save this page.");
    } finally { setSaving(false); }
  }

  return <section aria-label="Note Brain" className="min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-7">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        {pageId ? <Button variant="ghost" size="sm" disabled={dirty || saving} onClick={() => onNavigate(null)}><ArrowLeft className="size-4" />Graph</Button>
          : <h1 className="flex items-center gap-2 text-xl font-semibold"><Brain className="size-5" />Note Brain</h1>}
        {pageId && pageMatches && (canEdit
          ? <div className="flex items-center gap-2">
            {saved && <span role="status" className="text-xs text-muted-foreground">Saved</span>}
            {dirty && <Button variant="ghost" size="sm" disabled={saving} onClick={() => { setMarkdown(page.markdown); setSaveError(""); }}>Reset edits</Button>}
            <Button size="sm" disabled={!dirty || saving || !markdown.trim()} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button>
          </div>
          : <Button size="sm" variant="outline" onClick={() => onContext(page.projectId)}>Switch to {branchName(page.projectId)}</Button>)}
      </div>
      {loadError ? <div role="alert" className="flex items-center gap-3 py-5 text-sm"><span>{loadError}</span><Button variant="outline" size="sm" onClick={() => setVersion(n => n + 1)}>Retry</Button></div>
        : pageId && pageMatches ? <>
          <h2 className="mb-4 text-lg font-medium">{page.title}</h2>
          {saveError && <p role="alert" className="mb-4 text-sm text-destructive">{saveError}</p>}
          <Editor key={page.id} editorId={`note-brain:${page.id}`} aria-label="Note Brain Markdown" value={markdown}
            onChange={value => { setMarkdown(value); setSaved(false); }} maxLength={Math.max(BRAIN_MARKDOWN_MAX, page.markdown.length)}
            initialMode="source" hideAttachmentButton readOnly={!canEdit} disabled={saving} />
        </> : !pageId && index ? <>
          <p className="mb-4 text-sm text-muted-foreground">Persistent knowledge from Global and your projects. Select a page to read it.</p>
          <BrainGraph index={index} openPage={onNavigate} selectBranch={id => { setBranchId(id); list.current?.scrollIntoView({ block: "nearest" }); list.current?.focus(); }} />
          <div ref={list} id="brain-branches" tabIndex={-1} className="mt-5">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div className="relative min-w-48 flex-1"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input className="pl-9" aria-label="Search Note Brain pages" placeholder="Search pages…" value={query} onChange={event => setQuery(event.target.value)} />
              </div>
              {branchId !== undefined && <Button variant="outline" size="sm" onClick={() => setBranchId(undefined)}>All branches</Button>}
            </div>
            {branches.every(branch => !branch.pages.length) ? <p className="py-4 text-sm text-muted-foreground">{query ? "No pages match your search." : "No durable knowledge in this view yet."}</p>
              : <div className="grid gap-3 sm:grid-cols-2">{branches.filter(branch => branch.pages.length).map(branch => <div key={branch.projectId || "global"} className="rounded-lg border border-border p-3">
                <h2 className="mb-2 flex items-center gap-2 text-sm font-medium"><GitBranch className="size-4 text-muted-foreground" />{branch.name}</h2>
                {branch.pages.map(node => <Button key={node.id} variant="ghost" size="sm" className="w-full justify-start gap-2 text-left" onClick={() => onNavigate(node.id)}>
                  <FileText className="size-3.5 text-muted-foreground" /><span className="truncate">{node.title}</span>
                </Button>)}
              </div>)}</div>}
          </div>
        </> : <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading Note Brain…</p>}
    </div>
  </section>;
}
