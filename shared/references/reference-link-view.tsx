"use client";

import {ReferenceResultIcon,ReferenceResultMetadata} from "./reference-appearance";
import type { ReactNode } from "react";
import type { ReferenceResult } from "@/shared/references/reference-search";
import { referenceHref, parseReferenceLink } from "@/shared/references/reference-link";
import { internalLinkNavigation,parseInternalLink } from "@/shared/references/internal-link";
import { LinkIcon } from "@/shared/references/link-icon";
import { HoverPreview } from "@/shared/ui/hover-preview";
import { InternalLinkPreviewContent } from "@/shared/references/internal-link-preview";
import { usePublicMarkdownShare } from "@/shared/sharing/public-markdown-context";
import { cn } from "@/shared/ui/utils";

const labels = {skill:"Skill",automation:"Automation","calendar-event":"Calendar event",file:"File",canvas:"Canvas",plan:"Plan",note:"Note",issue:"Issue",browser:"Browser",terminal:"Terminal",memory:"Memory",chat:"Chat",device:"Device"};

/** Non-document previews use the already selected metadata, never arbitrary URL fetching. */
export function ReferencePreviewContent({reference}:{reference:ReferenceResult}) {
  return <div data-reference-preview={reference.kind}>
    <div className="flex items-start gap-2">
      <ReferenceResultIcon item={reference}/>
      <div className="min-w-0">
        <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{labels[reference.kind]}</div>
        <div className="mt-0.5 line-clamp-2 break-words text-xs font-medium">{reference.label}</div>
      </div>
    </div>
    <ReferenceResultMetadata item={reference}/>
    {reference.path?<p className="mt-2 line-clamp-2 break-all text-[10px] text-muted-foreground">{reference.path}</p>:null}
    <p className="mt-2 text-[10px] text-muted-foreground">{reference.kind === "device" ? "Open device settings" : "Open " + labels[reference.kind].toLowerCase()}</p>
  </div>;
}

/** Saved reference identity is authoritative; labels alone never create a destination. */
export function ReferenceLink({reference,children,className,appearance="inline"}:{
  reference:ReferenceResult;children?:ReactNode;className?:string;appearance?:"inline"|"chip";
}) {
  const share=usePublicMarkdownShare();
  const href=referenceHref(reference);
  if(share || !href || (!parseInternalLink(href)&&!parseReferenceLink(href)))return <span>{children || "@"+reference.label}</span>;
  const target=parseInternalLink(href);
  const browserHref=reference.kind==="browser" && /^https?:\/\//i.test(reference.path || "") ? reference.path : undefined;
  const webHref=reference.kind==="calendar-event"&&target?internalLinkNavigation(target).href:reference.kind==="chat" ? "/?c="+encodeURIComponent(reference.chatId || reference.id) : browserHref;
  return <HoverPreview content={target
    ? <InternalLinkPreviewContent target={target} chatId={reference.chatId || null}/>
    : <ReferencePreviewContent reference={reference}/>}>
    <a href={webHref || href} data-reference-kind={reference.kind}
      className={cn(
        "focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        appearance === "chip"
          ? "flex min-w-0 items-center gap-1 self-stretch pl-2 hover:text-foreground"
          : "reference-mention text-primary underline decoration-dotted decoration-primary/60 underline-offset-4 hover:decoration-solid hover:text-primary/80",
        className,
      )}
      onClick={event=>{
        if(webHref && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey))return;
        event.preventDefault();event.stopPropagation();
        window.dispatchEvent(new CustomEvent("ai-chat:open-reference",{detail:reference}));
      }}
      onAuxClick={event=>{
        if(!webHref && event.button===1){event.preventDefault();window.dispatchEvent(new CustomEvent("ai-chat:open-reference",{detail:reference}));}
      }}>
      {appearance === "inline" ? <LinkIcon href={browserHref || href}/> : null}{children || "@"+reference.label}
    </a>
  </HoverPreview>;
}
