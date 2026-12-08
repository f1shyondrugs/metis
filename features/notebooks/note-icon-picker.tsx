"use client";

import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties, type KeyboardEvent } from "react";
import { FileText, Loader2, Pencil, Search } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { NoteIcon } from "../../shared/references/note-icon-view";
import { noteLucideIcon, parseNoteIcon, searchNoteIcons } from "@/shared/references/note-icon";
import { projectIconLabel } from "@/shared/references/project-appearance";
import { PROJECT_COLORS } from "@/shared/contracts/project-constants";
import { ImageFramingDialog } from "@/shared/attachments/image-framing-dialog";
import { createCroppedNoteIcon,makeIconPreview } from "./custom-note-icon";
import { cn } from "@/shared/ui/utils";

const EmojiPicker = lazy(() => import("emoji-picker-react"));
const emojiTheme = {
  "--epr-bg-color": "var(--popover)", "--epr-category-label-bg-color": "var(--popover)",
  "--epr-search-input-bg-color": "var(--muted)", "--epr-search-input-bg-color-active": "var(--muted)",
  "--epr-text-color": "var(--popover-foreground)", "--epr-picker-border-color": "transparent",
  "--epr-highlight-color": "var(--ring)", "--epr-hover-bg-color": "var(--muted)",
  "--epr-focus-bg-color": "var(--muted)", "--epr-emoji-size": "24px",
} as CSSProperties;

export function NoteIconPicker({ value, onChange, label="Page",fallback,disabled=false,noteId }: { noteId?:string; value: string | null | undefined; onChange: (icon: string | null) => void;label?:string;fallback?:ReactNode;disabled?:boolean }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("icons");
  const [query, setQuery] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const [limit, setLimit] = useState(60);
  const upload = useRef<HTMLInputElement>(null), pending = useRef<AbortController|null>(null);
  const [preview,setPreview]=useState<string|null>(null), [imageError,setImageError]=useState(""), [working,setWorking]=useState(false);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  const list = useRef<HTMLDivElement>(null);
  const { resolvedTheme, forcedTheme } = useTheme();
  const selected = parseNoteIcon(value);
  const matches = useMemo(() => {
    const names = searchNoteIcons(query);
    if (query.trim()) return names;
    const favorites = ["file-text", "check", "check-check", "circle-check", "list-checks", "book-open", "lightbulb", "calendar", "folder", "star", "rocket", "palette"];
    return [...new Set([...(selected?.kind === "lucide" ? [selected.name] : []), ...favorites, ...names])];
  }, [query, selected?.kind === "lucide" ? selected.name : null]);
  function choose(icon: string | null) { onChange(icon); setOpen(false); }
  function chooseColor(next: string | null) {
    setColor(next);
    if (selected?.kind === "lucide") onChange(noteLucideIcon(selected.name, next));
  }
  function moveInGrid(event: KeyboardEvent<HTMLDivElement>) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 };
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-page-icon]")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || !(event.key in offsets || event.key === "Home" || event.key === "End")) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, index + offsets[event.key]));
    buttons[next]?.focus();
  }
  return <><Popover open={open} onOpenChange={next => {
    setOpen(next);
    if (next) { setQuery(""); setLimit(60); setColor(selected?.kind === "lucide" ? selected.color : null); setTab(selected?.kind==="image"&&noteId?"custom":"icons"); setImageError(""); }
  }}>
    <PopoverTrigger asChild>
      <button type="button" disabled={disabled} aria-label={(value?"Change ":"Add ")+label.toLowerCase()+" icon"} title={value ? "Change icon" : "Add icon"}
        className="group relative inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-2xl transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {value ? <NoteIcon value={value} className="size-6" /> : fallback || <FileText aria-hidden="true" className="size-6 text-muted-foreground" />}
        <Pencil aria-hidden="true" className="absolute bottom-0.5 right-0.5 size-3 rounded-sm bg-background text-muted-foreground opacity-40 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto p-3" style={{ maxHeight: "min(36rem, var(--radix-popover-content-available-height))" }} aria-label={label+" icon picker"}>
      <p className="text-sm font-medium">{label} icon</p>
      <Tabs value={tab} onValueChange={setTab} className="min-h-0 gap-3">
        <TabsList className={cn("grid w-full", noteId?"grid-cols-3":"grid-cols-2")}><TabsTrigger value="icons">Icons</TabsTrigger><TabsTrigger value="emojis">Emojis</TabsTrigger>{noteId&&<TabsTrigger value="custom">Custom</TabsTrigger>}</TabsList>
        <TabsContent value="icons" className="min-h-0 space-y-3">
          <div className="space-y-1.5"><p className="text-xs font-medium text-muted-foreground">Icon color</p>
            <div className="flex flex-wrap gap-1" aria-label="Page icon colors">
              <button type="button" aria-label="Default icon color" aria-pressed={!color} title="Default color" className={cn("flex size-7 items-center justify-center rounded-full border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", !color ? "border-foreground" : "border-border")} onClick={() => chooseColor(null)}>A</button>
              {PROJECT_COLORS.map(item => <button key={item} type="button" aria-label={"Icon color " + item} aria-pressed={color === item} title={item}
                className={cn("size-7 rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", color === item ? "border-foreground" : "border-transparent")} style={{ backgroundColor: item }} onClick={() => chooseColor(item)} />)}
              <label className="relative flex size-7 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-border text-xs" title="Custom icon color">
                <span aria-hidden="true">+</span><input type="color" aria-label="Custom icon color" value={color || "#6366f1"} className="absolute inset-0 size-full cursor-pointer opacity-0" onChange={event => chooseColor(event.target.value)} />
              </label>
            </div>
          </div>
          <div className="relative"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
            <Input autoFocus value={query} aria-label="Search page icons" placeholder="Search icons… e.g. check" className="h-10 pl-9" onChange={event => { setQuery(event.target.value); setLimit(60); list.current?.scrollTo(0, 0); }}
              onKeyDown={event => {
                if (event.key === "Enter" && matches.length) { event.preventDefault(); choose(noteLucideIcon(matches[0], color)); }
                if (event.key === "ArrowDown") { event.preventDefault(); list.current?.querySelector<HTMLButtonElement>("button")?.focus(); }
              }} />
          </div>
          <p className="text-xs text-muted-foreground" role="status">{matches.length.toLocaleString("en")} icons</p>
          <div ref={list} className="max-h-56 overflow-y-auto overscroll-contain" onKeyDown={moveInGrid}>
            {matches.length ? <div className="grid grid-cols-6 gap-1">{matches.slice(0, limit).map(name => <button key={name} data-page-icon type="button" title={projectIconLabel("lucide:" + name)} aria-label={"Select " + projectIconLabel("lucide:" + name)} aria-pressed={selected?.kind === "lucide" && selected.name === name}
              className="flex min-h-11 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-muted" onClick={() => choose(noteLucideIcon(name, color))}>
              <NoteIcon value={noteLucideIcon(name, color)} className="size-5" />
            </button>)}</div> : <p className="py-6 text-center text-sm text-muted-foreground">No icons found. Try another name.</p>}
            {matches.length > limit ? <Button type="button" variant="ghost" className="mt-2 h-11 w-full" onClick={() => setLimit(n => n + 60)}>Show more icons</Button> : null}
          </div>
        </TabsContent>
        <TabsContent value="emojis" className="min-h-0">
          <div style={emojiTheme}><Suspense fallback={<p role="status" className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading emojis…</p>}>
            {open && tab === "emojis" ? <EmojiPicker colorScheme={(forcedTheme || resolvedTheme) === "dark" ? "dark" : "light"} width="100%" height={340} emojiStyle="native" searchPlaceholder="Search emojis…" autoFocusSearch previewConfig={{ showPreview: false }} onEmojiClick={data => choose(data.emoji)} /> : null}
          </Suspense></div>
        </TabsContent>
        {noteId && <TabsContent value="custom" className="space-y-3">
          <p className="text-sm text-muted-foreground">Upload an image and crop it to a square. Only the thumbnail is saved.</p>
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={()=>upload.current?.click()}>Choose image…</Button>
          <input ref={upload} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Upload page icon image" onChange={async event=>{
            const file=event.target.files?.[0];event.target.value="";if(!file)return;
            try{const url=await makeIconPreview(file);setImageError("");setOpen(false);setPreview(url);}catch(e){setImageError(e instanceof Error?e.message:"Could not open image.");}
          }}/>
          {imageError && <p role="alert" className="text-xs text-destructive">{imageError}</p>}
        </TabsContent>}
      </Tabs>
      {value ? <Button type="button" variant="ghost" className="h-11 w-full shrink-0 text-muted-foreground" onClick={() => choose(null)}>Remove icon</Button> : null}
    </PopoverContent>
  </Popover>
    {noteId && <ImageFramingDialog value={preview} kind="icon" busy={working} error={imageError} onClose={()=>{if(!working){setPreview(null);setImageError("");}}} onApply={async framed=>{
      if(!preview || pending.current)return;
      const abort=new AbortController();pending.current=abort;setWorking(true);setImageError("");
      try{const icon=await createCroppedNoteIcon(noteId,preview,framed,abort.signal);if(!abort.signal.aborted){choose(icon);setPreview(null);}}
      catch(e){if(!abort.signal.aborted)setImageError(e instanceof Error?e.message:"Could not crop image.");}
      finally{if(!abort.signal.aborted){pending.current=null;setWorking(false);}}
    }}/>}
  </>;
}
