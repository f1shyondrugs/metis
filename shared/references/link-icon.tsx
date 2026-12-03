"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, ClipboardList, PanelsTopLeft, FileText, Workflow, CircleDot, Globe, Puzzle, Terminal, Brain, MessageSquare, File, Link2, Mail, Monitor, Users } from "lucide-react";
import { parseInternalLink } from "@/shared/references/internal-link";
import { parseReferenceLink } from "@/shared/references/reference-link";
import { parseWorkspaceFileLink } from "@/shared/attachments/workspace-file-link";
import { isFileUrl } from "@/shared/attachments/file-types";
import { NoteIcon } from "@/shared/references/note-icon-view";
import { WebsiteIcon } from "@/shared/references/website-icon";
import { sourceFaviconUrl } from "@/shared/references/message-sources";
import { usePublicMarkdownShare } from "@/shared/sharing/public-markdown-context";
import { cn } from "@/shared/ui/utils";

const icons = { skill: Puzzle, "calendar-event":CalendarDays, plan: ClipboardList, canvas: PanelsTopLeft, note: FileText, automation: Workflow, issue: CircleDot,
  browser: Globe, terminal: Terminal, memory: Brain, chat: MessageSquare, file: File, device: Monitor, subagent: Users };
const pending = new Map<string, Promise<string | null>>();
function loadNoteIcon(id: string,kind:string) {
  const url = "/api/internal-link-preview?" + new URLSearchParams({ kind, id, view: "icon" });
  let request = pending.get(url);
  if (!request) {
    request = fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8_000) }).then(async response => {
      if (!response.ok) return null;
      const value = await response.json() as { icon?: unknown };
      return typeof value.icon === "string" ? value.icon : null;
    }).catch(() => null).finally(() => pending.delete(url));
    pending.set(url, request);
  }
  return request;
}

/** Display only: never changes the destination, label or saved Markdown. */
export function LinkIcon({ href = "", kind, id, icon, className, fallback }: {
  href?: string; kind?: string; id?: string; icon?: string | null; className?: string; fallback?: ReactNode;
}) {
  const share = usePublicMarkdownShare();
  const target = parseInternalLink(href) || parseReferenceLink(href);
  const resolvedKind = kind || target?.kind || (parseWorkspaceFileLink(href) || isFileUrl(href) ? "file"
    : /^https?:\/\//i.test(href) ? "browser" : /^mailto:/i.test(href) ? "mail" : /^subagent:\/\//i.test(href) ? "subagent" : "link");
  const noteId = (resolvedKind === "note"||resolvedKind==="automation") ? id || target?.id : undefined;
  const host = useRef<HTMLSpanElement>(null);
  const [loaded, setLoaded] = useState<{ id: string; icon: string | null } | null>(null);
  useEffect(() => {
    if (!noteId || share || icon !== undefined) return;
    let current = true;
    const load = () => { void loadNoteIcon(noteId,resolvedKind).then(value => { if (current) setLoaded({ id: resolvedKind+":"+noteId, icon: value }); }); };
    if (typeof IntersectionObserver === "undefined" || !host.current) { load(); return () => { current = false; }; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
    });
    observer.observe(host.current);
    return () => { current = false; observer.disconnect(); };
  }, [noteId, resolvedKind,share, icon]);
  const Icon = resolvedKind === "mail" ? Mail : icons[resolvedKind as keyof typeof icons] || Link2;
  const favicon = resolvedKind === "browser" && !target ? sourceFaviconUrl(href) : undefined;
  const effectiveIcon=icon!==undefined?icon:share&&noteId?share.noteIcons?.[noteId]??null:loaded&&loaded.id===resolvedKind+":"+noteId?loaded.icon:null;
  return <span ref={host} aria-hidden="true" data-link-icon-kind={resolvedKind}
    className={cn("mr-1 inline-flex size-[1em] shrink-0 items-center justify-center align-[-0.15em] leading-none", className)}>
    {resolvedKind === "note" || resolvedKind==="automation"&&effectiveIcon ? <NoteIcon value={effectiveIcon} className="size-full" /> : favicon ? <WebsiteIcon src={favicon} className="size-full" fallback={fallback ?? <Icon className="size-full" />} /> : fallback ?? <Icon className="size-full" />}
  </span>;
}
