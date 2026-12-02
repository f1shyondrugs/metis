"use client";
import { ignoresNavigationSwipe } from "@/features/app-shell/navigation-swipe";


type createSidebarGesturesBindings = {
  swipeRef: React.RefObject<{ x: number; y: number; ignored: boolean; } | null>;
  mobileNavOpen: boolean;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  workspaceOpen: boolean;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  workspaces: import("@/server/db/store").WorkspaceItem[];
};
export function createSidebarGestures({
  swipeRef, mobileNavOpen, setMobileNavOpen, workspaceOpen, setWorkspaceOpen, setActiveWorkspaceId,
  workspaces,
}: createSidebarGesturesBindings) {

  function handleTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    if (event.touches.length !== 1) {
      swipeRef.current = null;
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const selection = window.getSelection();
    const hasSelectedText = Boolean(selection && !selection.isCollapsed && selection.toString().trim());
    const ignored = Boolean(
      hasSelectedText ||
        ignoresNavigationSwipe(target, event.currentTarget),
    );
    const touch = event.touches[0];
    swipeRef.current = { x: touch.clientX, y: touch.clientY, ignored };
  }

  function handleTouchMove(event: React.TouchEvent<HTMLDivElement>) {
    const start = swipeRef.current;
    if (!start) return;
    if (event.touches.length !== 1) { start.ignored = true; return; }
    const touch = event.touches[0];
    const dx = Math.abs(touch.clientX - start.x), dy = Math.abs(touch.clientY - start.y);
    if (dy > 12 && dy > dx) start.ignored = true;
  }

  function handleTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start || start.ignored || typeof window === "undefined" || window.innerWidth >= 768) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim()) return;
    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (Math.abs(deltaX) < 64 || Math.abs(deltaX) < Math.abs(deltaY) * 1.35) return;

    if (mobileNavOpen) {
      if (deltaX < 0) setMobileNavOpen(false);
      return;
    }

    if (deltaX > 0) {
      if (workspaceOpen) {
        setWorkspaceOpen(false);
      } else {
        setMobileNavOpen(true);
      }
      return;
    }
    setMobileNavOpen(false);
    setActiveWorkspaceId((current) => current ?? workspaces[0]?.id ?? null);
    setWorkspaceOpen(true);
  }
  return { handleTouchStart, handleTouchMove, handleTouchEnd };
}
