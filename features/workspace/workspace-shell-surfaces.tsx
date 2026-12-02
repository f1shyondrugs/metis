"use client";

import type { WorkspaceItem } from "@/shared/contracts/chat-client";
import { ClipboardList, Palette, LoaderCircle } from "lucide-react";

export function WorkspaceIcon({ type, className }: { type: WorkspaceItem["type"]; className?: string }) {
  return type === "plan"
    ? <ClipboardList className={className} />
    : <Palette className={className} />;
}

export function WorkspaceLoadingSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center" role="status" aria-label="Loading workspace">
      <div className="flex items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    </div>
  );
}
