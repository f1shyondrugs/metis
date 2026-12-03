"use client";

import { readJsonResponse } from "@/features/chat/session/chat-navigation";
import type { BrowserTab } from "@/shared/contracts/chat-client";
import { toast } from "sonner";
import { MAX_ATTACHMENTS } from "@/shared/attachments/upload-limits";
import { startUpload, waitForUpload } from "@/shared/attachments/background-uploads";
import type { PointerEvent as ReactPointerEvent } from "react";
import { KeyboardEvent, useEffect, useState } from "react";
import { createBrowserFramePresenter } from "@/features/workspace/browser/browser-frame-presenter";
import { fitBrowserFrame } from "@/features/workspace/browser/browser-tab-presentation";
import type { RefObject } from "react";
import type { AccountView } from "@/features/account/account-panel";
import type { ChatSessionState } from "@/shared/contracts/chat-client";
import type { useBrowserWorkspaceState } from "./use-browser-workspace-state";
export function useBrowserWorkspace({ browserState, loadingChatId, activeChatId, activeChatIdRef, workspaceOpen, workspaceMounted, workspaceTab, accountView, calendarOpen, notesOpen, automationsOpen, projectHomeId, workspaceFullscreen, workspaceWidth }: {
  browserState: ReturnType<typeof useBrowserWorkspaceState>;
  loadingChatId: string | null;
  activeChatId: string | null;
  activeChatIdRef: RefObject<string | null>;
  workspaceOpen: boolean;
  workspaceMounted: boolean;
  workspaceTab: NonNullable<ChatSessionState["workspaceTab"]>;
  accountView: AccountView | null;
  calendarOpen: boolean;
  notesOpen: boolean;
  automationsOpen: boolean;
  projectHomeId: string | null;
  workspaceFullscreen: boolean;
  workspaceWidth: number;
}) {
  const [browserSessionStatus, setBrowserSessionStatus] = useState<"inactive" | "protected-ended" | null>(null);
  const {
    browserHasFrameRef,
    setBrowserHasFrame,
    browserLoadingRef,
    setBrowserLoading,
    setBrowserError,
    browserFrameUpdatedAtRef,
    browserSocketRef,
    activeBrowserTabId,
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
    browserTabs,
    browserUrl,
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
    browserUrlRef,
    browserRealtime,
    browserFps,
    browserDefaultViewport,
    activeBrowserTabIdRef,
    setBrowserFrameSize,
  } = browserState;

  function markBrowserFrameVisible() {
    setBrowserSessionStatus(null);
    if (!browserHasFrameRef.current) {
      browserHasFrameRef.current = true;
      setBrowserHasFrame(true);
    }
    if (browserLoadingRef.current) {
      browserLoadingRef.current = false;
      setBrowserLoading(false);
    }
  }

  function beginBrowserLoading() {
    browserLoadingRef.current = true;
    setBrowserLoading(true);
    setBrowserError("");
  }

  function clearBrowserFrame() {
    browserFrameUpdatedAtRef.current = null;
    if (browserHasFrameRef.current) {
      browserHasFrameRef.current = false;
      setBrowserHasFrame(false);
    }
  }

  function sendBrowserStreamAction(action: string, extra: Record<string, unknown> = {}) {
    if (loadingChatId || !activeChatId) return false;
    const socket = browserSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type: "action", action, tabId: activeBrowserTabId, ...extra }));
    return true;
  }

  function showBrowserScreenshot(source: string) {
    browserFramePresenterRef.current?.push(source);
  }

  async function performBrowserAction(action: string, extra: Record<string, unknown> = {}) {
    const chatId = activeChatId;
    const tabId = activeBrowserTabId;
    if (!chatId || loadingChatId) return null;
    const navigationVersion = browserNavigationVersionRef.current;
    setBrowserLoading(true);
    setBrowserError("");
    try {
      const response = await fetch("/api/browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, action, tabId, ...extra }),
      });
      const data = await readJsonResponse<{ error?: string; screenshot?: string; url?: string; tabId?: string; tabs?: BrowserTab[]; viewport?: { width: number; height: number } }>(response);
      if (!response.ok) throw new Error(data.error || "Browser action failed");
      if (activeChatIdRef.current !== chatId) return null;
      if (data.tabId) setBrowserSessionStatus(null);
      if (data.screenshot) showBrowserScreenshot(`data:image/jpeg;base64,${data.screenshot}`);
      if (data.tabs) setBrowserTabs(data.tabs);
      if (data.tabId) setActiveBrowserTabId(data.tabId);
      if (data.viewport) {
        setBrowserViewport(data.viewport);
        setBrowserWidthInput(String(data.viewport.width));
        setBrowserHeightInput(String(data.viewport.height));
      }
      if (typeof data.url === "string") {
        const syncedUrl = data.url === "about:blank" ? "" : data.url;
        setBrowserUrl(syncedUrl);
        if (action === "navigate") {
          browserInputDirtyRef.current = false;
          setBrowserInput(syncedUrl);
        } else if (!browserInputDirtyRef.current && navigationVersion === browserNavigationVersionRef.current) {
          setBrowserInput(syncedUrl);
        }
      }
      return data;
    } catch (error) {
      setBrowserError(error instanceof Error ? error.message : "Browser action failed");
      return null;
    } finally {
      setBrowserLoading(false);
    }
  }

  async function uploadFilesToBrowser(files: FileList, event?: DragEvent) {
    if (!activeChatId || browserFileUploading) return;
    let point: { x: number; y: number } | undefined;
    if (event) {
      const rect = browserScreenshotRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0 || event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
        toast.error("Drop files onto an upload area inside the browser page."); return;
      }
      point = { x: (event.clientX - rect.left) / rect.width * browserViewport.width,
        y: (event.clientY - rect.top) / rect.height * browserViewport.height };
    }
    const incoming = Array.from(files);
    if (!incoming.length || incoming.length > MAX_ATTACHMENTS || incoming.some(file => !file.size)) {
      toast.error("Choose up to 10 non-empty files."); return;
    }
    setBrowserFileUploading(true);
    try {
      // Capture this chat, tab and drop location before any background upload waits.
      const tasks = incoming.map(file => startUpload(file, { label: "Browser · " + (browserTabs.find(tab => tab.id === activeBrowserTabId)?.title || "Page") }));
      const uploaded = await Promise.all(tasks.map(waitForUpload));
      const result = await performBrowserAction(point ? "drop_files" : "upload_files", {
        uploadIds: uploaded.map(file => file.id), url: browserUrl || "about:blank", ...(point || {}),
      });
      if (result) toast.success("Files delivered to the browser page");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Browser upload failed");
    } finally { setBrowserFileUploading(false); }
  }

  const browserNeedsInstall = /playwright chromium is not installed|executable doesn't exist|install browser/i.test(browserError);

  async function installBrowser() {
    if (browserInstalling) return;
    setBrowserInstalling(true);
    setBrowserError("");
    try {
      const response = await fetch("/api/browser/install", { method: "POST" });
      const data = await readJsonResponse<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Browser installation failed");
      await performBrowserAction("screenshot");
    } catch (error) {
      setBrowserError(error instanceof Error ? error.message : "Browser installation failed");
    } finally {
      setBrowserInstalling(false);
    }
  }

  function navigateBrowser(url: string) {
    const rawUrl = url.trim();
    if (!rawUrl) return;
    const explicitScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(rawUrl);
    const looksLikeHost = /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|[^\s]+\.[^\s]+)(?::\d+)?(?:[/?#].*)?$/i.test(rawUrl);
    const nextUrl = explicitScheme
      ? rawUrl
      : looksLikeHost
        ? `${/^(localhost|(?:\d{1,3}\.){3}\d{1,3})(?::|\/|$)/i.test(rawUrl) ? "http" : "https"}://${rawUrl}`
        : `https://www.google.com/search?q=${encodeURIComponent(rawUrl)}`;
    browserInputDirtyRef.current = false;
    browserNavigationVersionRef.current += 1;
    beginBrowserLoading();
    if (!sendBrowserStreamAction("navigate", { url: nextUrl })) {
      void performBrowserAction("navigate", { url: nextUrl });
    }
  }
  navigateBrowserRef.current = navigateBrowser;

  function resizeBrowser() {
    const width = Math.max(320, Math.min(2560, Number(browserWidthInput) || 1280));
    const height = Math.max(240, Math.min(1600, Number(browserHeightInput) || 800));
    setBrowserWidthInput(String(width));
    setBrowserHeightInput(String(height));
    if (!sendBrowserStreamAction("resize", { width, height })) void performBrowserAction("resize", { width, height });
  }

  function openBrowserTab(url = "") {
    browserInputDirtyRef.current = false;
    void performBrowserAction("new_tab").then((result) => {
      if (!result?.tabId) return;
      if (url) void performBrowserAction("navigate", { url, tabId: result.tabId });
      else void performBrowserAction("screenshot", { tabId: result.tabId });
    });
  }
  openBrowserTabRef.current = openBrowserTab;

  function closeBrowserTab(tabId: string) {
    if (browserTabs.length <= 1) return;
    browserInputDirtyRef.current = false;
    if (!sendBrowserStreamAction("close_tab", { tabId })) {
      void performBrowserAction("close_tab", { tabId });
    }
  }

  function openBrowserUrlInNewTab() {
    const url = (browserUrl || browserInput).trim();
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function clickBrowserAt(element: HTMLImageElement, clientX: number, clientY: number) {
    if (!browserScreenshotRef.current?.src) return;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(browserViewport.width, ((clientX - rect.left) / rect.width) * browserViewport.width));
    const y = Math.max(0, Math.min(browserViewport.height, ((clientY - rect.top) / rect.height) * browserViewport.height));
    browserViewportRef.current?.focus();
    if (!sendBrowserStreamAction("click", { x, y })) void performBrowserAction("click", { x, y });
  }

  function beginBrowserPointer(event: ReactPointerEvent<HTMLImageElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    browserPointerGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
    };
  }

  function moveBrowserPointer(event: ReactPointerEvent<HTMLImageElement>) {
    const gesture = browserPointerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
  }

  function endBrowserPointer(event: ReactPointerEvent<HTMLImageElement>) {
    const gesture = browserPointerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    browserPointerGestureRef.current = null;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    const distance = Math.hypot(dx, dy);
    // Treat a stationary release as a click even when the user holds the
    // pointer down while interacting with a verification control. A swipe
    // scrolls the remote page on mouse, tablet, and touch devices.
    if (distance < 9) {
      clickBrowserAt(event.currentTarget, event.clientX, event.clientY);
      return;
    }
    if (Math.abs(dy) >= 7) {
      const rect = event.currentTarget.getBoundingClientRect();
      const viewportDelta = rect.height > 0
        ? (gesture.startY - event.clientY) * (browserViewport.height / rect.height)
        : (gesture.startY - event.clientY);
      const deltaY = Math.max(-1600, Math.min(1600, viewportDelta));
      if (!sendBrowserStreamAction("scroll", { deltaY })) void performBrowserAction("scroll", { deltaY });
    }
  }

  function toggleBrowserKeyboard() {
    const input = browserKeyboardInputRef.current;
    if (!input) return;
    if (browserKeyboardOpen) {
      input.blur();
      setBrowserKeyboardOpen(false);
      browserViewportRef.current?.focus();
      return;
    }
    input.focus();
    setBrowserKeyboardOpen(true);
  }

  function typeBrowserText(event: React.ChangeEvent<HTMLTextAreaElement>) {
    const text = event.currentTarget.value;
    if (!text) return;
    event.currentTarget.value = "";
    if (!sendBrowserStreamAction("type", { text })) void performBrowserAction("type", { text });
  }

  function pressBrowserKey(event: KeyboardEvent<HTMLElement>) {
    const modifiers = [
      event.ctrlKey ? "Control" : "",
      event.altKey ? "Alt" : "",
      event.shiftKey ? "Shift" : "",
      event.metaKey ? "Meta" : "",
    ].filter(Boolean);
    const aliases: Record<string, string> = {
      " ": "Space",
      Esc: "Escape",
      Del: "Delete",
      Left: "ArrowLeft",
      Right: "ArrowRight",
      Up: "ArrowUp",
      Down: "ArrowDown",
    };
    const key = aliases[event.key] || event.key;
    if (!key || key === "Unidentified") return;
    const press = [...modifiers, key].join("+");
    event.preventDefault();
    event.stopPropagation();
    if (!sendBrowserStreamAction("press", { key: press })) void performBrowserAction("press", { key: press });
  }

  const browserStreamVisible = workspaceOpen && workspaceMounted && workspaceTab === "browser" &&
    !accountView && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId && browserDocumentVisible;

  useEffect(() => { setBrowserSessionStatus(null); }, [activeChatId]);

  useEffect(() => {
    if (!browserStreamVisible || !browserEnabled || !activeChatId || loadingChatId) return;
    const screenshotNode = browserScreenshotRef.current;
    if (!screenshotNode) return;
    const presenter = createBrowserFramePresenter(screenshotNode, markBrowserFrameVisible);
    browserFramePresenterRef.current = presenter;
    let reconnectTimer: number | null = null;
    let disposed = false;
    const connect = () => {
      if (disposed) return;
      if (browserUrlRef.current.trim()) beginBrowserLoading();
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const query = new URLSearchParams({
        chatId: activeChatId,
        tabId: activeBrowserTabId,
        quality: "70",
        realtime: browserRealtime ? "1" : "0",
        fps: String(browserFps),
        frameAck: "1",
        width: String(browserDefaultViewport.width),
        height: String(browserDefaultViewport.height),
      });
      const socket = new WebSocket(`${protocol}//${window.location.host}/api/browser/stream?${query}`);
      browserSocketRef.current = socket;
      socket.binaryType = "blob";
      let frameSequence: number | undefined;
      socket.onmessage = (event) => {
        if (disposed || browserSocketRef.current !== socket) return;
        if (typeof event.data === "string") {
          try {
            const message = JSON.parse(event.data) as { type?: string; sequence?: number; url?: string; tabId?: string; activeTabId?: string; title?: string; viewport?: { width: number; height: number }; tabs?: BrowserTab[]; message?: string; status?: string };
            if (message.type === "frame") {
              frameSequence = Number.isSafeInteger(message.sequence) && message.sequence! > 0 ? message.sequence : undefined;
            } else if (message.type === "session" && (message.status === "inactive" || message.status === "protected-ended")) {
              const protectedEnded = message.status === "protected-ended";
              setBrowserSessionStatus(current => protectedEnded || current === "protected-ended" ? "protected-ended" : "inactive");
              clearBrowserFrame();
              browserLoadingRef.current = false;
              setBrowserLoading(false);
              if (protectedEnded) {
                browserUrlRef.current = "";
                setBrowserUrl("");
                setBrowserInput("");
              }
              setActiveBrowserTabId("browser-1");
              setBrowserTabs([{ id: "browser-1", title: "New tab", url: "" }]);
            } else if (message.type === "meta") {
              setBrowserSessionStatus(null);
              const url = message.url === "about:blank" ? "" : (message.url || "");
              if (url !== browserUrlRef.current) {
                browserUrlRef.current = url;
                setBrowserUrl(url);
              }
              if (!browserInputDirtyRef.current) {
                setBrowserInput((current) => current === url ? current : url);
              }
              const nextTabId = message.activeTabId || message.tabId;
              if (nextTabId && nextTabId !== activeBrowserTabIdRef.current) {
                setActiveBrowserTabId(nextTabId);
              }
              if (message.tabs) {
                setBrowserTabs((current) => {
                  if (
                    current.length === message.tabs!.length &&
                    current.every((tab, index) => {
                      const next = message.tabs![index];
                      return tab.id === next.id && tab.url === next.url && tab.title === next.title;
                    })
                  ) return current;
                  return message.tabs!;
                });
              } else if (message.title && message.tabId) {
                setBrowserTabs((current) => {
                  const tab = current.find((item) => item.id === message.tabId);
                  return !tab || (tab.title === message.title && tab.url === url) ? current :
                    current.map((item) => item.id === message.tabId ? { ...item, title: message.title!, url } : item);
                });
              }
              if (message.viewport) {
                const viewport = message.viewport;
                setBrowserViewport((current) =>
                  current.width === viewport.width && current.height === viewport.height ? current : viewport,
                );
                setBrowserWidthInput((current) => current === String(viewport.width) ? current : String(viewport.width));
                setBrowserHeightInput((current) => current === String(viewport.height) ? current : String(viewport.height));
              }
            } else if (message.type === "error") {
              setBrowserError(message.message || "Browser stream failed");
              browserLoadingRef.current = false;
              setBrowserLoading(false);
            }
          } catch { /* Ignore malformed stream metadata. */ }
          return;
        }
        const blob = event.data instanceof Blob ? event.data : new Blob([event.data], { type: "image/jpeg" });
        const sequence = frameSequence;
        frameSequence = undefined;
        presenter.push(blob, sequence === undefined ? undefined : () => {
          // TCP delivery does not mean the page has decoded/displayed the image.
          // Release exactly this frame only once the presenter is done with it.
          if (!disposed && browserSocketRef.current === socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "frame_ack", sequence }));
          }
        });
      };
      socket.onclose = () => {
        if (browserSocketRef.current === socket) browserSocketRef.current = null;
        if (!disposed) reconnectTimer = window.setTimeout(connect, 1000);
      };
    };
    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (browserSocketRef.current) browserSocketRef.current.close();
      browserSocketRef.current = null;
      presenter.dispose();
      if (browserFramePresenterRef.current === presenter) browserFramePresenterRef.current = null;
      clearBrowserFrame();
      browserLoadingRef.current = false;
      setBrowserLoading(false);
    };
  }, [browserStreamVisible, activeChatId, activeBrowserTabId, browserDefaultViewport.width, browserDefaultViewport.height, loadingChatId, browserEnabled, browserRealtime, browserFps]);

  useEffect(() => {
    if (workspaceTab !== "browser") return;
    const node = browserViewportRef.current;
    if (!node) return;

    const update = () => {
      const rect = node.getBoundingClientRect();
      const next = fitBrowserFrame(
        rect.width,
        rect.height,
        browserViewport.width,
        browserViewport.height,
      );
      setBrowserFrameSize((current) =>
        current.width === next.width && current.height === next.height ? current : next,
      );
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [browserViewport.height, browserViewport.width, workspaceFullscreen, workspaceTab, workspaceWidth]);
  return {
    browserSessionStatus,
    navigateBrowser,
    uploadFilesToBrowser,
    beginBrowserLoading,
    clearBrowserFrame,
    sendBrowserStreamAction,
    performBrowserAction,
    closeBrowserTab,
    openBrowserTab,
    toggleBrowserKeyboard,
    typeBrowserText,
    pressBrowserKey,
    openBrowserUrlInNewTab,
    resizeBrowser,
    beginBrowserPointer,
    moveBrowserPointer,
    endBrowserPointer,
    browserNeedsInstall,
    installBrowser,
  };
}
