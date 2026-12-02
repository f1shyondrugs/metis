"use client";

import { useState, useRef, useEffect } from "react";
import type { BrowserTab } from "@/shared/contracts/chat-client";
import type { BrowserAgentPointerHandle } from "@/features/workspace/browser/browser-agent-pointer";
import type { BrowserFramePresenter } from "@/features/workspace/browser/browser-frame-presenter";

export function useBrowserWorkspaceState() {
  const [browserUrl, setBrowserUrl] = useState("");
  const [browserInput, setBrowserInput] = useState("");
  const [browserKeyboardOpen, setBrowserKeyboardOpen] = useState(false);
  const browserKeyboardInputRef = useRef<HTMLTextAreaElement>(null);
  const [browserTabs, setBrowserTabs] = useState<BrowserTab[]>([
    { id: "browser-1", title: "New tab", url: "" },
  ]);
  const [activeBrowserTabId, setActiveBrowserTabId] = useState("browser-1");
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserHasFrame, setBrowserHasFrame] = useState(false);
  const browserHasFrameRef = useRef(false);
  const browserLoadingRef = useRef(false);
  const browserUrlRef = useRef("");
  const [browserHistory, setBrowserHistory] = useState<Array<{ id: number; url: string; title: string | null; ts: number }>>([]);
  const browserAgentPointerRef = useRef<BrowserAgentPointerHandle>(null);
  const browserUrlUpdatedAtRef = useRef("");
  const [browserHistoryOpen, setBrowserHistoryOpen] = useState(false);
  const [browserError, setBrowserError] = useState("");
  const [browserInstalling, setBrowserInstalling] = useState(false);
  const [browserFileUploading, setBrowserFileUploading] = useState(false);
  const browserFileInputRef = useRef<HTMLInputElement>(null);
  const [browserViewport, setBrowserViewport] = useState({ width: 1280, height: 800 });
  const [browserFrameSize, setBrowserFrameSize] = useState({ width: 0, height: 0 });
  const [browserWidthInput, setBrowserWidthInput] = useState("1280");
  const [browserHeightInput, setBrowserHeightInput] = useState("800");
  const [browserRealtime, setBrowserRealtime] = useState(true);
  const [browserEnabled, setBrowserEnabled] = useState(true);
  const [browserFps, setBrowserFps] = useState(5);
  const [browserDefaultViewport, setBrowserDefaultViewport] = useState({ width: 1280, height: 800 });
  const browserSocketRef = useRef<WebSocket | null>(null);
  const browserFramePresenterRef = useRef<BrowserFramePresenter | null>(null);
  const [browserDocumentVisible, setBrowserDocumentVisible] = useState(true);
  useEffect(() => {
    const update = () => setBrowserDocumentVisible(document.visibilityState !== "hidden");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const browserViewportRef = useRef<HTMLDivElement | null>(null);
  const browserScreenshotRef = useRef<HTMLImageElement | null>(null);
  const browserFrameUpdatedAtRef = useRef<number | null>(null);
  const browserScreenshotPlaceholderRef = useRef<HTMLDivElement | null>(null);
  const browserPointerGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const browserInputDirtyRef = useRef(false);
  const browserNavigationVersionRef = useRef(0);
  const openBrowserTabRef = useRef<(url?: string) => void>(() => {});
  const navigateBrowserRef = useRef<(url: string) => void>(() => {});
  const activeBrowserTabIdRef = useRef("browser-1");
  return {
    browserTabs,
    activeBrowserTabId,
    activeBrowserTabIdRef,
    browserUrlRef,
    browserUrl,
    browserLoadingRef,
    browserLoading,
    browserHasFrameRef,
    browserHasFrame,
    browserUrlUpdatedAtRef,
    setBrowserHasFrame,
    setBrowserLoading,
    setBrowserError,
    browserFrameUpdatedAtRef,
    browserSocketRef,
    browserFramePresenterRef,
    browserNavigationVersionRef,
    setBrowserTabs,
    setActiveBrowserTabId,
    setBrowserViewport,
    setBrowserWidthInput,
    setBrowserHeightInput,
    setBrowserUrl,
    browserInputDirtyRef,
    setBrowserInput,
    browserFileUploading,
    browserScreenshotRef,
    browserViewport,
    setBrowserFileUploading,
    browserError,
    browserInstalling,
    setBrowserInstalling,
    navigateBrowserRef,
    browserWidthInput,
    browserHeightInput,
    openBrowserTabRef,
    browserInput,
    browserViewportRef,
    browserPointerGestureRef,
    browserKeyboardInputRef,
    browserKeyboardOpen,
    setBrowserKeyboardOpen,
    browserDocumentVisible,
    browserEnabled,
    browserRealtime,
    browserFps,
    browserDefaultViewport,
    setBrowserFrameSize,
    browserAgentPointerRef,
    setBrowserHistory,
    setBrowserRealtime,
    setBrowserEnabled,
    setBrowserFps,
    setBrowserDefaultViewport,
    browserFileInputRef,
    browserHistory,
    browserFrameSize,
  };
}
