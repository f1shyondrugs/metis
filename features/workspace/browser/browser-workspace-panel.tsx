"use client";

import { browserViewportPhase, browserFrameVisible } from "@/features/workspace/browser/browser-viewport-phase";
import { FileDropZone } from "@/shared/attachments/file-drop-zone";
import { cn } from "@/shared/ui/utils";
import { Button } from "@/shared/ui/button";
import { BrowserTabIcon } from "@/features/workspace/browser/browser-tab-presentation";
import { X, Plus, ArrowLeft, ArrowRight, RotateCcw, Keyboard, Settings2, LockKeyhole, Globe2, LoaderCircle, ExternalLink, Upload, MoreHorizontal, Download } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent, PopoverHeader, PopoverTitle } from "@/shared/ui/popover";
import { BrowserSettingsControls } from "@/features/settings/sections/browser-settings-controls";
import { Input } from "@/shared/ui/input";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { BrowserAgentPointer } from "@/features/workspace/browser/browser-agent-pointer";
import { BrowserPageSkeleton, BrowserPageEmpty } from "@/features/workspace/browser/browser-page-skeleton";
import { BrowserFrameIndicator } from "@/features/workspace/browser/browser-frame-indicator";
import type { useBrowserWorkspaceState } from "./use-browser-workspace-state";
import type { useBrowserWorkspace } from "./use-browser-workspace";
export function BrowserWorkspacePanel({ browserState, browserCommands, workspaceOpen, activeChatId, updateBrowserSettings, workspaceWidthInput, setWorkspaceWidthInput, applyWorkspaceWidth, workspaceWidth }: {
  browserState: ReturnType<typeof useBrowserWorkspaceState>;
  browserCommands: ReturnType<typeof useBrowserWorkspace>;
  workspaceOpen: boolean;
  activeChatId: string | null;
  updateBrowserSettings: (settings: { browserEnabled?: boolean; browserRealtime?: boolean; browserFps?: number; browserViewportWidth?: number; browserViewportHeight?: number }) => void;
  workspaceWidthInput: string;
  setWorkspaceWidthInput: (value: string) => void;
  applyWorkspaceWidth: (width: number, options?: { unpinSidebar?: boolean }) => void;
  workspaceWidth: number;
}) {
  const {
    browserLoading,
    browserHasFrame,
    browserUrl,
    browserEnabled,
    browserFileUploading,
    browserFileInputRef,
    browserTabs,
    activeBrowserTabId,
    browserInputDirtyRef,
    setActiveBrowserTabId,
    setBrowserUrl,
    setBrowserInput,
    browserLoadingRef,
    setBrowserLoading,
    browserInput,
    browserKeyboardOpen,
    browserKeyboardInputRef,
    setBrowserKeyboardOpen,
    browserRealtime,
    browserFps,
    browserDefaultViewport,
    browserWidthInput,
    setBrowserWidthInput,
    browserHeightInput,
    setBrowserHeightInput,
    browserHistory,
    browserViewportRef,
    browserFrameSize,
    browserViewport,
    browserScreenshotRef,
    browserFrameUpdatedAtRef,
    browserPointerGestureRef,
    browserAgentPointerRef,
    browserError,
    browserInstalling,
  } = browserState;
  const {
    uploadFilesToBrowser,
    beginBrowserLoading,
    clearBrowserFrame,
    sendBrowserStreamAction,
    performBrowserAction,
    closeBrowserTab,
    openBrowserTab,
    navigateBrowser,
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
  } = browserCommands;
  const browserPhase = browserViewportPhase({
    loading: browserLoading,
    hasFrame: browserHasFrame,
    url: browserUrl,
  });
  const showBrowserFrame = browserFrameVisible({
    loading: browserLoading,
    hasFrame: browserHasFrame,
    url: browserUrl,
  });

  const browserPanel = (
<FileDropZone className="relative flex min-h-0 flex-1 flex-col gap-1.5" enabled={workspaceOpen && browserEnabled && Boolean(activeChatId) && !browserFileUploading}
                title="Drop files into the browser" detail="Files go to the upload area under your pointer."
                onFiles={(files, event) => void uploadFilesToBrowser(files, event)}>
                <input ref={browserFileInputRef} type="file" multiple className="hidden" aria-label="Upload files to browser" onChange={event => {
                  if (event.target.files?.length) void uploadFilesToBrowser(event.target.files);
                  event.target.value = "";
                }} />
                <div className="flex h-8 shrink-0 items-end gap-1 overflow-x-auto rounded-lg border border-border/50 bg-muted/15 px-1 pt-1 max-sm:h-7">
                  {browserTabs.map((tab) => (
                    <div key={tab.id} className={cn(
                      "group flex h-7 max-w-52 shrink-0 items-center rounded-t-lg border border-transparent text-xs transition-colors",
                      tab.id === activeBrowserTabId
                        ? "border-border/40 bg-background/95 text-foreground shadow-[0_-1px_10px_rgba(0,0,0,0.08)]"
                        : "text-muted-foreground hover:bg-background/45 hover:text-foreground",
                    )}>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        className="h-7 min-w-0 flex-1 justify-start gap-1.5 rounded-t-lg px-2 text-xs hover:bg-transparent"
                        title={tab.title}
                        onClick={() => {
                          browserInputDirtyRef.current = false;
                          setActiveBrowserTabId(tab.id);
                          setBrowserUrl(tab.url);
                          setBrowserInput(tab.url);
                          if (tab.url.trim()) beginBrowserLoading();
                          else {
                            browserLoadingRef.current = false;
                            setBrowserLoading(false);
                            clearBrowserFrame();
                          }
                          if (!sendBrowserStreamAction("select_tab", { tabId: tab.id })) {
                            void performBrowserAction("select_tab", { tabId: tab.id });
                          }
                        }}
                      >
                        <BrowserTabIcon tab={tab} />
                        <span className="min-w-0 truncate text-left">{tab.title || "New tab"}</span>
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="mr-0.5 size-5 shrink-0 rounded-md opacity-55 hover:opacity-100"
                        aria-label={`Close ${tab.title || "browser tab"}`}
                        title="Close tab"
                        disabled={browserTabs.length <= 1}
                        onClick={() => closeBrowserTab(tab.id)}
                      >
                        <X className="size-3" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="mb-0.5 size-6 shrink-0 rounded-md"
                    aria-label="New browser tab"
                    title="New tab"
                    onClick={() => openBrowserTab()}
                  >
                    <Plus className="size-3.5" />
                  </Button>
                </div>

                <form
                  className="flex h-10 shrink-0 items-center gap-1 rounded-lg border border-border/55 bg-background p-1 max-sm:h-9"
                  onSubmit={(event) => {
                    event.preventDefault();
                    navigateBrowser(browserInput);
                  }}
                >
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Back" title="Back" onClick={() => void performBrowserAction("back")}>
                    <ArrowLeft className="size-3.5" />
                  </Button>
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg max-sm:hidden" aria-label="Forward" title="Forward" onClick={() => void performBrowserAction("forward")}>
                    <ArrowRight className="size-3.5" />
                  </Button>
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Reload" title="Reload" onClick={() => void performBrowserAction("reload")}>
                    <RotateCcw className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={browserKeyboardOpen ? "secondary" : "ghost"}
                    className="hidden size-7 shrink-0 rounded-lg max-sm:inline-flex"
                    aria-label={browserKeyboardOpen ? "Hide keyboard" : "Show keyboard"}
                    aria-pressed={browserKeyboardOpen}
                    title={browserKeyboardOpen ? "Hide keyboard" : "Show keyboard"}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={toggleBrowserKeyboard}
                  >
                    <Keyboard className="size-3.5" />
                  </Button>
                  <textarea
                    ref={browserKeyboardInputRef}
                    aria-label="Type into browser page"
                    autoCapitalize="off"
                    autoCorrect="off"
                    enterKeyHint="done"
                    rows={1}
                    tabIndex={-1}
                    className="pointer-events-none fixed left-1/2 top-1/2 h-px w-px resize-none overflow-hidden border-0 p-0 opacity-0"
                    onFocus={() => setBrowserKeyboardOpen(true)}
                    onBlur={() => setBrowserKeyboardOpen(false)}
                    onChange={typeBrowserText}
                    onKeyDown={pressBrowserKey}
                  />
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Browser settings" title="Browser settings">
                        <Settings2 className="size-3.5" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-80">
                      <PopoverHeader>
                        <PopoverTitle>Browser settings</PopoverTitle>
                      </PopoverHeader>
                      <BrowserSettingsControls
                        compact
                        browserEnabled={browserEnabled}
                        browserRealtime={browserRealtime}
                        browserFps={browserFps}
                        browserViewportWidth={browserDefaultViewport.width}
                        browserViewportHeight={browserDefaultViewport.height}
                        onChange={updateBrowserSettings}
                      />
                    </PopoverContent>
                  </Popover>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-border/30 bg-muted/35 px-2 focus-within:border-border/60 focus-within:bg-muted/45">
                    {browserUrl.startsWith("https://") ? <LockKeyhole className="size-3 shrink-0 text-muted-foreground/75" /> : <Globe2 className="size-3 shrink-0 text-muted-foreground/75" />}
                    <Input
                      value={browserInput}
                      onChange={(event) => { browserInputDirtyRef.current = true; setBrowserInput(event.target.value); }}
                      placeholder="Search or enter address"
                      className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 text-xs shadow-none focus-visible:ring-0"
                    />
                    {browserLoading ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" /> : null}
                  </div>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="size-7 shrink-0 rounded-lg max-sm:hidden"
                    disabled={!browserUrl.trim() && !browserInput.trim()}
                    aria-label="Open in system browser"
                    title="Open in system browser"
                    onClick={openBrowserUrlInNewTab}
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Upload files to browser page" title="Upload files to browser page"
                    disabled={!activeChatId || !browserEnabled || browserFileUploading} onClick={() => browserFileInputRef.current?.click()}>
                    {browserFileUploading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Browser options" title="Browser options">
                        <MoreHorizontal className="size-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-72">
                                            <DropdownMenuLabel>Panel width</DropdownMenuLabel>
                      <div className="flex items-center gap-1 px-1.5 pb-2">
                      <Input value={workspaceWidthInput} onChange={(event) => setWorkspaceWidthInput(event.target.value)} onBlur={() => applyWorkspaceWidth(Number(workspaceWidthInput) || workspaceWidth)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyWorkspaceWidth(Number(workspaceWidthInput) || workspaceWidth); } }} aria-label="Workspace panel width" className="h-7 w-full px-2 text-[11px]" inputMode="numeric" />
                      <span className="text-xs text-muted-foreground">px</span>
                      <Button type="button" size="xs" variant="secondary" className="h-7" onClick={() => applyWorkspaceWidth(Number(workspaceWidthInput) || workspaceWidth)}>Set</Button>
                      </div>
<DropdownMenuLabel>Viewport</DropdownMenuLabel>
                      <div className="flex items-center gap-1 px-1.5 pb-2">
                        <Input value={browserWidthInput} onChange={(event) => setBrowserWidthInput(event.target.value)} aria-label="Browser width" className="h-7 w-full px-2 text-[11px]" inputMode="numeric" />
                        <span className="text-xs text-muted-foreground">×</span>
                        <Input value={browserHeightInput} onChange={(event) => setBrowserHeightInput(event.target.value)} aria-label="Browser height" className="h-7 w-full px-2 text-[11px]" inputMode="numeric" />
                        <Button type="button" size="xs" variant="secondary" className="h-7" onClick={resizeBrowser}>Set</Button>
                      </div>
                      {browserHistory.length ? (
                        <>
                          <DropdownMenuLabel className="pt-1">Recent</DropdownMenuLabel>
                          {browserHistory.slice(0, 6).map((entry) => (
                            <DropdownMenuItem
                              key={entry.id}
                              className="min-w-0 gap-2"
                              title={entry.url}
                              onSelect={() => {
                                browserInputDirtyRef.current = false;
                                setBrowserInput(entry.url);
                                navigateBrowser(entry.url);
                              }}
                            >
                              <span className="w-9 shrink-0 text-[10px] tabular-nums text-muted-foreground">
                                {new Date(entry.ts).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" })}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-xs">{entry.title || entry.url}</span>
                            </DropdownMenuItem>
                          ))}
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </form>

                <div
                  ref={browserViewportRef}
                  tabIndex={0}
                  role="application"
                  aria-label="Embedded browser viewport. Click the page, then type or use keyboard shortcuts."
                  data-browser-viewport
                  data-browser-phase={browserPhase}
                  className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-border/45 bg-[#090a0b] p-1.5 outline-none shadow-inner focus-visible:ring-2 focus-visible:ring-primary/45"
                  onKeyDown={pressBrowserKey}
                  onWheel={(event) => {
                    event.preventDefault();
                    if (!sendBrowserStreamAction("scroll", { deltaY: event.deltaY })) void performBrowserAction("scroll", { deltaY: event.deltaY });
                  }}
                >
                  <div
                    className="relative shrink-0 overflow-hidden rounded-[10px] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.34)] ring-1 ring-white/10"
                    style={browserFrameSize.width > 0 && browserFrameSize.height > 0
                      ? { width: `${browserFrameSize.width}px`, height: `${browserFrameSize.height}px` }
                      : { width: "100%", aspectRatio: `${browserViewport.width} / ${browserViewport.height}` }}
                  >
                    {/* The browser stream mutates src with short-lived blob URLs frame by frame. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      ref={browserScreenshotRef}
                      onLoad={(event) => {
                        if (event.currentTarget.getAttribute("src") && event.currentTarget.naturalWidth > 0) {
                          browserFrameUpdatedAtRef.current = Date.now();
                        }
                      }}
                      alt="Server browser page"
                      draggable={false}
                      className={cn(
                        "metis-browser-page-surface absolute inset-0 h-full w-full object-fill cursor-default",
                        showBrowserFrame ? "block" : "hidden",
                      )}
                      onPointerDown={beginBrowserPointer}
                      onPointerMove={moveBrowserPointer}
                      onPointerUp={endBrowserPointer}
                      onPointerCancel={() => { browserPointerGestureRef.current = null; }}
                    />
                    <BrowserAgentPointer ref={browserAgentPointerRef} />
                    {browserPhase === "loading" ? <BrowserPageSkeleton /> : null}
                    {browserPhase === "empty" ? <BrowserPageEmpty
                      protectedEnded={browserCommands.browserSessionStatus === "protected-ended"}
                      reopen={browserCommands.browserSessionStatus === "inactive" && /^https?:\/\//i.test(browserUrl) ? () => navigateBrowser(browserUrl) : undefined}
                    /> : null}
                  </div>
                  <BrowserFrameIndicator updatedAtRef={browserFrameUpdatedAtRef} />
                </div>
                {browserError ? (
                  browserNeedsInstall ? (
                    <div className="shrink-0 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2.5 text-xs text-foreground">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">Browser engine isn’t installed</p>
                          <p className="mt-0.5 text-muted-foreground">Metis needs Chromium for the embedded browser.</p>
                        </div>
                        <Button type="button" size="sm" variant="secondary" className="h-7 shrink-0 gap-1.5" onClick={() => void installBrowser()} disabled={browserInstalling}>
                          {browserInstalling ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                          {browserInstalling ? "Installing…" : "Install browser"}
                        </Button>
                      </div>
                      <p className="mt-2 border-t border-amber-500/15 pt-2 font-mono text-[10px] text-muted-foreground">pnpm exec playwright install chromium</p>
                    </div>
                  ) : (
                    <div className="shrink-0 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">{browserError}</div>
                  )
                ) : null}
              </FileDropZone>
  );
  return browserPanel;
}
