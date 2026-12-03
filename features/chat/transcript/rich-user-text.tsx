"use client";

import { LinkIcon } from "@/shared/references/link-icon";
import { LinkPreview } from "@/shared/references/link-preview";
import { parseNotebookLink } from "@/shared/references/notebook-link";
import { useNotebookLink } from "@/shared/references/use-notebook-link";
import { FileLink } from "@/shared/attachments/file-link";
import { internalLinkNavigation, parseInternalLink } from "@/shared/references/internal-link";
import { parseWorkspaceFileLink } from "@/shared/attachments/workspace-file-link";
import { isFileUrl } from "@/shared/attachments/file-types";
import { parseRichUserText } from "@/shared/references/user-text-links";
import { composerReferenceLabel, composerReferenceLabels } from "@/shared/references/composer-references";
import { ReferenceLink } from "@/shared/references/reference-link-view";
import { parseReferenceLink } from "@/shared/references/reference-link";
import type { ReferenceResult } from "@/shared/references/reference-search";
import { ExternalLink } from "lucide-react";
import { memo, useEffect, useState } from "react";

type Reference = {
  kind?: string;
  id?: string;
  label: string;
  chatId?: string;
  path?: string;
  sessionId?: string;
  target?: string;
  detail?: string;
};

function dispatchInternalLink(href: string) {
  const local=parseNotebookLink(href,typeof window==="undefined"?undefined:window.location.origin);
  const target = parseInternalLink(href) || (local?.type==="note"?{kind:"note" as const,id:local.id,blockId:local.blockId}:null);
  if (!target) return false;
  const navigation = internalLinkNavigation(target);
  window.dispatchEvent(new CustomEvent(navigation.event, { detail: navigation.detail }));
  return true;
}

function RichLink({ href, children, ...props }: { href: string; children: string; "aria-describedby"?: string }) {
  const [hovered, setHovered] = useState(false);
  const [modifierHeld, setModifierHeld] = useState(false);
  const notebook=useNotebookLink(href);
  const internal = Boolean(parseInternalLink(href)) || notebook?.type==="note";
  useEffect(() => {
    if (!hovered || internal) return;
    const update = (event: KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setModifierHeld(true);
    };
    const clear = (event: KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setModifierHeld(false);
    };
    window.addEventListener("keydown", update);
    window.addEventListener("keyup", clear);
    return () => {
      window.removeEventListener("keydown", update);
      window.removeEventListener("keyup", clear);
    };
  }, [hovered, internal]);
  return (
    <a
      {...props}
      href={href}
      target={notebook?.type==="share"?"_blank":undefined}
      rel={notebook?.type==="share"?"noopener noreferrer":undefined}
      className="inline-flex min-w-0 max-w-full items-center underline underline-offset-2 hover:text-primary"
      onMouseEnter={(event) => {
        setHovered(true);
        setModifierHeld(event.ctrlKey || event.metaKey);
      }}
      onMouseLeave={() => {
        setHovered(false);
        setModifierHeld(false);
      }}
      onClick={(event) => {
        if(notebook&&(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey))return;
        if(notebook?.type==="share")return;
        event.preventDefault();
        if (dispatchInternalLink(href)) return;
        if (event.ctrlKey || event.metaKey) {
          window.open(href, "_blank", "noopener,noreferrer");
          return;
        }
        window.dispatchEvent(new CustomEvent("ai-chat:open-browser", { detail: href }));
      }}
    >
      <LinkIcon href={href} /><span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      {hovered && modifierHeld && !internal ? (
        <ExternalLink className="ml-1 size-3.5 animate-in fade-in text-muted-foreground" aria-label="Ctrl-click opens in a new tab" />
      ) : null}
    </a>
  );
}

export const RichUserText = memo(function RichUserText({
  content,
  references = [],
}: {
  content: string;
  references?: Reference[];
}) {
  const labels = references.flatMap(composerReferenceLabels).filter(Boolean);
  const parts = parseRichUserText(content, labels);

  return (
    <>
      {parts.map((part, index) => {
        if (part.kind === "mention") {
          const label = part.text.slice(1);
          const reference = references.find(item => composerReferenceLabel(item) === label)
            ?? references.find(item => composerReferenceLabels(item).includes(label));
          return reference?.kind && reference.id
            ? <ReferenceLink key={index} reference={reference as ReferenceResult}>{part.text}</ReferenceLink>
            : <span key={index}>{part.text}</span>;
        }
        if (part.kind === "link") {
          const reference=parseReferenceLink(part.href);
          if(reference)return <ReferenceLink key={index} reference={reference}>{part.label}</ReferenceLink>;
          if (parseWorkspaceFileLink(part.href) || isFileUrl(part.href)) {
            return <FileLink key={`${part.href}-${index}`} href={part.href}>{part.label}</FileLink>;
          }
          return <LinkPreview key={`${part.href}-${index}`} href={part.href}>
            <RichLink href={part.href}>{part.label}</RichLink>
          </LinkPreview>;
        }
        return <span key={`${part.text}-${index}`}>{part.text}</span>;
      })}
    </>
  );
});
