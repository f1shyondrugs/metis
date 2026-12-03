"use client";
import { ArrowUp, ArrowDown, Search, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";


type TranscriptFindProps = {
  findOpen: boolean;
  findInputRef: React.RefObject<HTMLInputElement | null>;
  findQuery: string;
  setFindQuery: React.Dispatch<React.SetStateAction<string>>;
  setFindMatchIndex: React.Dispatch<React.SetStateAction<number>>;
  findMatchCount: number;
  findMatchIndex: number;
  setFindOpen: React.Dispatch<React.SetStateAction<boolean>>;
};

export function TranscriptFind({ findOpen, findInputRef, findQuery, setFindQuery, setFindMatchIndex, findMatchCount, findMatchIndex, setFindOpen }: TranscriptFindProps) {
  return (
    <>
      {findOpen ? (
        <div data-chat-find className="fixed right-4 top-3 z-50 flex items-center gap-1.5 rounded-xl border border-border/60 bg-popover/95 p-1.5 shadow-lg backdrop-blur">
          <Search className="ml-1 size-4 text-muted-foreground" />
          <Input
            ref={findInputRef}
            value={findQuery}
            onChange={(event) => {
              setFindQuery(event.target.value);
              setFindMatchIndex(0);
            }}
            placeholder="Find in chat"
            aria-label="Find in chat"
            className="h-8 w-44 border-0 bg-transparent px-2 text-xs shadow-none focus-visible:ring-0"
          />
          <span className="min-w-12 px-1 text-center text-xs tabular-nums text-muted-foreground">
            {findMatchCount ? `${findMatchIndex + 1}/${findMatchCount}` : "0/0"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Previous match"
            title="Previous match"
            disabled={!findMatchCount}
            onClick={() => setFindMatchIndex((current) => (current - 1 + findMatchCount) % findMatchCount)}
          >
            <ArrowUp className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Next match"
            title="Next match"
            disabled={!findMatchCount}
            onClick={() => setFindMatchIndex((current) => (current + 1) % findMatchCount)}
          >
            <ArrowDown className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Close find"
            title="Close find"
            onClick={() => setFindOpen(false)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      ) : null}
    </>
  );
}
