"use client";

import { FileText } from "lucide-react";
import { ProjectIconGlyph } from "@/shared/references/project-avatar";
import { parseNoteIcon } from "@/shared/references/note-icon";
import { cn } from "@/shared/ui/utils";

export function NoteIcon({ value, className }: { value?: string | null; className?: string }) {
  const icon = parseNoteIcon(value);
  if (icon?.kind === "image") return <img alt="" aria-hidden="true" src={icon.src} draggable={false} width={64} height={64} className={cn("inline-block shrink-0 rounded-[20%] object-contain",className)} />;
  if (icon?.kind === "emoji") return <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center leading-none", className)}>{icon.text}</span>;
  return <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center", className)} style={icon?.kind === "lucide" && icon.color ? { color: icon.color } : undefined}>
    {icon?.kind === "lucide" ? <ProjectIconGlyph icon={"lucide:" + icon.name} className="size-full" /> : <FileText className="size-full text-muted-foreground" />}
  </span>;
}
