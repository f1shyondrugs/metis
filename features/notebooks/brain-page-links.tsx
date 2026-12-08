"use client";

import { useMemo, useState } from "react";
import { Link2, Plus, Search, X } from "lucide-react";
import { type BrainIndex, type BrainPage } from "@/shared/contracts/note-brain";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

export function BrainPageLinks({ index, page, canEdit, navigationLocked, onOpen, change }: {
  index: BrainIndex; page: BrainPage; canEdit: boolean; navigationLocked: boolean;
  onOpen: (id: string) => void; change: (target: string, add: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const pages = useMemo(() => new Map(index.branches.flatMap(branch => branch.pages.map(
    item => [item.id, {...item, branch:branch.name}] as const))), [index]);
  const neighbours = new Map<string,boolean>();
  for (const edge of index.edges) {
    if (edge.from !== page.id && edge.to !== page.id) continue;
    const id = edge.from === page.id ? edge.to : edge.from;
    if (id !== page.id && pages.has(id)) neighbours.set(id,
      Boolean(neighbours.get(id) || (edge.from === page.id && edge.manual)));
  }
  const term=query.trim().toLocaleLowerCase();
  const matches = Array.from(pages.values()).filter(item => item.id !== page.id && !neighbours.has(item.id)
    && (item.title+" "+item.branch).toLocaleLowerCase().includes(term)).slice(0,60);

  async function apply(target:string, add:boolean) {
    if (busy) return;
    setBusy(true);setError("");
    try { await change(target, add); if (add) setOpen(false); }
    catch (e) {setError(e instanceof Error ? e.message : "Could not change link.");}
    finally {setBusy(false);}
  }
  return <section className="mb-5 space-y-2" aria-label="Linked pages">
    <div className="flex flex-wrap items-center gap-2">
      {neighbours.size > 0 && <span className="text-xs text-muted-foreground">Linked pages</span>}
      {Array.from(neighbours, ([id, removable]) => {
        const item=pages.get(id)!;
        return <span key={id} className="inline-flex max-w-full items-center rounded-md border text-xs">
          <button type="button" className="inline-flex min-w-0 items-center gap-1.5 px-2 py-1.5 hover:underline" disabled={navigationLocked} title={item.branch+" / "+item.title} onClick={()=>onOpen(id)}>
            <Link2 className="size-3 shrink-0" aria-hidden="true"/><span className="truncate">{item.title}</span></button>
          {removable && canEdit && <button type="button" className="px-1.5 py-1.5 text-muted-foreground hover:text-foreground" aria-label={"Unlink "+item.title} disabled={busy} onClick={()=>void apply(id,false)}><X className="size-3"/></button>}
        </span>;
      })}
      {canEdit && <Popover open={open} onOpenChange={value=>{setOpen(value);setQuery("");setError("");}}>
        <PopoverTrigger asChild><Button type="button" variant="ghost" size="sm"><Plus className="size-3.5"/>Link page</Button></PopoverTrigger>
        <PopoverContent align="start" className="w-80 max-w-[85vw]" aria-label="Link a Note Brain page">
          <div className="relative"><Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground"/><Input autoFocus type="search" aria-label="Find a page" placeholder="Find a page…" className="pl-8" value={query} onChange={e=>setQuery(e.target.value)}/></div>
          <div className="max-h-64 overflow-auto">
            {matches.map(item=><button key={item.id} type="button" disabled={busy} onClick={()=>void apply(item.id,true)} className="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-ring">
              <span className="max-w-full truncate">{item.title}</span><span className="text-xs text-muted-foreground">{item.branch}</span></button>)}
            {!matches.length && <p className="p-2 text-sm text-muted-foreground">No matching pages.</p>}
          </div>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </PopoverContent>
      </Popover>}
    </div>
    {!open && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
