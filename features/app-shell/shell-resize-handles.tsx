"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/shared/ui/utils";
import { WORKSPACE_MAX_WIDTH, WORKSPACE_MIN_WIDTH } from "@/features/workspace/workspace-layout";

export const SIDEBAR_MIN_WIDTH = 200;

export const SIDEBAR_MAX_WIDTH = 420;

export function SidebarResizeHandle({
  width,
  onWidthChange,
}: {
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ pointerX: number; width: number } | null>(null);
  const widthRef = useRef(width);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  const stopDragging = useCallback(() => {
    startRef.current = null;
    setDragging(false);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const onPointerMove = (event: PointerEvent) => {
      const start = startRef.current;
      if (!start) return;
      event.preventDefault();
      onWidthChange(
        Math.min(
          SIDEBAR_MAX_WIDTH,
          Math.max(
            SIDEBAR_MIN_WIDTH,
            Math.round(start.width + event.clientX - start.pointerX),
          ),
        ),
      );
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopDragging);
    window.addEventListener("pointercancel", stopDragging);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
    };
  }, [dragging, onWidthChange, stopDragging]);

  useEffect(() => () => stopDragging(), [stopDragging]);

  function startDragging(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    startRef.current = { pointerX: event.clientX, width: widthRef.current };
    setDragging(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onWidthChange(
        Math.min(SIDEBAR_MAX_WIDTH, widthRef.current + 16),
      );
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      onWidthChange(
        Math.max(SIDEBAR_MIN_WIDTH, widthRef.current - 16),
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      onWidthChange(SIDEBAR_MIN_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      onWidthChange(SIDEBAR_MAX_WIDTH);
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat sidebar"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={startDragging}
      onKeyDown={onKeyDown}
      className={cn(
        "absolute inset-y-0 right-0 z-10 hidden w-3 translate-x-1/2 cursor-col-resize items-center justify-center md:flex",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        dragging && "bg-primary/10",
      )}
    >
      <span
        className={cn(
          "h-full w-px bg-border/50 transition-colors",
          dragging && "bg-primary",
        )}
      />
    </div>
  );
}

export function WorkspaceResizeHandle({
  width,
  onWidthChange,
}: {
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ pointerX: number; width: number } | null>(null);
  const widthRef = useRef(width);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  const stopDragging = useCallback(() => {
    startRef.current = null;
    setDragging(false);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const onPointerMove = (event: PointerEvent) => {
      const start = startRef.current;
      if (!start) return;
      onWidthChange(
        Math.min(
          WORKSPACE_MAX_WIDTH,
          Math.max(
            WORKSPACE_MIN_WIDTH,
            Math.round(start.width + start.pointerX - event.clientX),
          ),
        ),
      );
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopDragging);
    window.addEventListener("pointercancel", stopDragging);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
    };
  }, [dragging, onWidthChange, stopDragging]);

  useEffect(() => () => stopDragging(), [stopDragging]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize canvas"
      aria-valuemin={WORKSPACE_MIN_WIDTH}
      aria-valuemax={WORKSPACE_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        startRef.current = { pointerX: event.clientX, width: widthRef.current };
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          onWidthChange(Math.min(WORKSPACE_MAX_WIDTH, widthRef.current + 16));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          onWidthChange(Math.max(WORKSPACE_MIN_WIDTH, widthRef.current - 16));
        } else if (event.key === "Home") {
          event.preventDefault();
          onWidthChange(WORKSPACE_MIN_WIDTH);
        } else if (event.key === "End") {
          event.preventDefault();
          onWidthChange(WORKSPACE_MAX_WIDTH);
        }
      }}
      className={cn(
        "absolute inset-y-0 left-0 z-10 hidden w-3 -translate-x-1/2 cursor-col-resize touch-none select-none items-center justify-center sm:flex",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        dragging && "bg-primary/10",
      )}
    >
      <span className={cn("h-10 w-0.5 rounded-full bg-border transition-colors", dragging && "bg-primary")} />
    </div>
  );
}
