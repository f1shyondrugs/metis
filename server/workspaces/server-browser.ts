import dns from "node:dns/promises";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { chromium, type BrowserContext, type Frame, type Locator, type Page } from "playwright";
import { config } from "@/server/runtime/config";
import { getUserExecutionIdentity, getUserAgentCwd } from "@/server/runtime/mcp";
import { isPrivateAddress } from "@/server/auth/url-security";
import { isPlaywrightBrowserMissing } from "@/server/workspaces/playwright-install";
import { browserUploadFiles, trackBrowserFileChooser, uploadBrowserFiles } from "@/server/workspaces/browser-file-upload";
import { closeBrowserResources, tryCloseBrowserResource } from "@/server/workspaces/browser-resource-cleanup";
import { BrowserCapacityError, browserBudget, browserLimit, isBrowserCapacityError, type BrowserReservation } from "@/server/workspaces/browser-capacity";
import { confirmOrdinarySandbox, nativeOrdinaryLaunch, ordinaryNativeEnabled } from "./ordinary-native-launch";
import { retainBrowserDownload } from "./browser-download-artifact";
import { BrowserProcessOwner } from "@/server/workspaces/browser-process-owner";

const MAX_SNAPSHOT_LENGTH = 120_000;
const SESSION_IDLE_MS = browserLimit("METIS_BROWSER_IDLE_MS", 15 * 60_000, 1_000, 3_600_000);
const PRESSURE_IDLE_MS = Math.min(SESSION_IDLE_MS, 60_000);
export const browserIdleSweepMs = Math.min(60_000, SESSION_IDLE_MS);

export class BrowserInactiveError extends Error {
  readonly code = "browser_inactive";
  constructor() { super("This browser session is inactive. Open a URL or a new tab to resume."); }
}
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_EPHEMERAL_CACHE_ENTRIES = 2_000;
const MAX_TABS = 12;
const MAX_OWNER_PAGES = 24;
const DEFAULT_VIEWPORT = { width: 1280, height: 800 };

type BrowserContextState = {
  ownerId: string;
  chatId: string;
  context: BrowserContext;
  tabs: Map<string, Page>;
  activeTabId: string;
  lastUsed: number;
  downloads: Set<Promise<unknown>>;
  retainedDownloadIds?: Set<string>;
};

type BrowserAction = {
  action: string;
  sessionId?: string;
  tabId?: string;
  url?: string;
  selector?: string;
  text?: string;
  key?: string;
  value?: string;
  targetSelector?: string;
  filePath?: string;
  downloadId?: string;
  downloadWorkspaceHint?: string;
  uploadIds?: string[];
  x?: number;
  y?: number;
  deltaY?: number;
  width?: number;
  height?: number;
  downloadPath?: string;
  exact?: boolean;
  timeoutMs?: number;
  includeScreenshot?: boolean;
  includeSnapshot?: boolean;
  steps?: BrowserAction[];
  frame?: string;
  source?: "agent" | "user";
  internalFast?: boolean;
};

type BrowserFormControl = {
  index: number;
  tag: string;
  type?: string;
  role?: string;
  id?: string;
  name?: string;
  selector?: string;
  label?: string;
  placeholder?: string;
  ariaLabel?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  visible?: boolean;
  options?: Array<{ value: string; text: string; selected: boolean }>;
  frame?: string;
  frameUrl?: string;
};

type BrowserResult = {
  sessionId: string;
  tabId: string;
  activeTabId: string;
  url: string;
  title: string;
  tabs: Array<{ id: string; url: string; title: string; favicon?: string }>;
  screenshot?: string;
  snapshot?: string;
  viewport: { width: number; height: number };
  downloadPath?: string;
  downloadFilename?: string;
  form?: { text: string; controls: BrowserFormControl[] };
  batch?: Array<{ index: number; action: string; ok: boolean; error?: string }>;
};

export type PointerKind = "click" | "drag" | "hover" | "type" | "scroll";

export type BrowserEventSource = "agent" | "user" | "background";

export type BrowserEventPayload = {
  type: "action" | "navigation" | "screenshot" | "pointer";
  source: BrowserEventSource;
  ownerId: string;
  chatId: string;
  tabId: string;
  url: string;
  title: string;
  action?: string;
  screenshot?: string;
  // Pointer events: viewport-relative FRACTIONS (0..1) so any stream resolution scales.
  x?: number;
  y?: number;
  pointerKind?: PointerKind;
  detail?: string;
  ts: number;
};

const recentBrowserHistory = new Map<string, { url: string; ts: number }>();
const recentOriginAccess = new Map<string, number>();
const pageActivity = new WeakMap<Page, { source: "agent" | "user"; expiresAt: number }>();
const pagePointerPosition = new WeakMap<Page, { x: number; y: number }>();

async function recordBrowserHistory(ownerId: string, chatId: string, tabId: string, url: string, title: string) {
  if (!url || url === "about:blank") return;
  const now = Date.now();
  const key = `${ownerId}:${chatId}:${tabId}`;
  const previous = recentBrowserHistory.get(key);
  // Redirect-heavy applications can emit the same main-frame navigation several
  // times in a few milliseconds. Keep history useful without writing duplicates.
  if (previous?.url === url && now - previous.ts < 2_000) return;
  recentBrowserHistory.set(key, { url, ts: now });
  try {
    const { getDatabase } = await import("@/server/db/sqlite");
    getDatabase().prepare("INSERT INTO browser_history (owner_id, chat_id, url, title, ts) VALUES (?, ?, ?, ?, ?)")
      .run(ownerId, chatId, url, title || "", now);
  } catch {
    // history persistence is best-effort, never break navigation
  }
}

function actionSource(action: BrowserAction): "agent" | "user" {
  return action.source === "agent" ? "agent" : "user";
}

function markPageActivity(page: Page, source: "agent" | "user") {
  // Page-driven redirects shortly after an action belong to that action. Later
  // timers/redirects are background activity and must not reopen the UI.
  pageActivity.set(page, { source, expiresAt: Date.now() + 5_000 });
}

function pageEventSource(page: Page): BrowserEventSource {
  const activity = pageActivity.get(page);
  return activity && activity.expiresAt >= Date.now() ? activity.source : "background";
}

async function emitPointerEvent(
  ownerId: string, chatId: string, tabId: string, page: Page,
  kind: PointerKind, detail?: string,
  coords?: { x?: number; y?: number }, selector?: string,
) {
  try {
    let x = coords?.x;
    let y = coords?.y;
    if ((x === undefined || y === undefined) && selector) {
      for (const frame of page.frames()) {
        const locator = frame.locator(selector).first();
        if (!(await locator.count().catch(() => 0))) continue;
        const box = await locator.boundingBox().catch(() => null);
        if (box) {
          x = box.x + box.width / 2;
          y = box.y + box.height / 2;
          break;
        }
      }
    }
    const viewport = page.viewportSize() || DEFAULT_VIEWPORT;
    const previous = pagePointerPosition.get(page);
    if (x === undefined || y === undefined) {
      x = previous?.x ?? viewport.width * 0.5;
      y = previous?.y ?? viewport.height * 0.5;
    }
    x = Math.max(0, Math.min(viewport.width, x));
    y = Math.max(0, Math.min(viewport.height, y));
    pagePointerPosition.set(page, { x, y });
    emitBrowserEvent({
      type: "pointer", source: pageEventSource(page), ownerId, chatId, tabId, url: page.url(), title: "",
      pointerKind: kind, detail,
      x: Math.max(0, Math.min(1, x / viewport.width)),
      y: Math.max(0, Math.min(1, y / viewport.height)),
      ts: Date.now(),
    });
  } catch {
    // pointer overlay is cosmetic — never break the action
  }
}

// The custom server entrypoint (server.mjs via tsx) and the Next-bundled route
// handlers can end up with separate module instances of this file; anchor the
// emitter on globalThis so every consumer observes the same instance.
const browserEventsGlobal = globalThis as typeof globalThis & { __metisBrowserEvents?: EventEmitter };
export const browserEvents: EventEmitter = browserEventsGlobal.__metisBrowserEvents || new EventEmitter();
browserEvents.setMaxListeners(200);
browserEventsGlobal.__metisBrowserEvents = browserEvents;

function emitBrowserEvent(payload: BrowserEventPayload) {
  try {
    browserEvents.emit("browser-event", payload);
  } catch {
    // Event emission must never break the browser action it reports.
  }
}

const pageMeta = new WeakMap<Page, { ownerId: string; chatId: string; tabId: string }>();

function createBrowserRegistry() {
  return {
    contextsByOwner: new Map<string, Set<BrowserContext>>(),
    credentialCapableContexts: new WeakSet<BrowserContext>(),
    persistentContexts: new Map<string, Promise<BrowserContext>>(),
    sessions: new Map<string, BrowserContextState>(),
    // Only the last explicitly opened HTTPS entry site can join a private SSO flow.
    loginEntryOrigins: new WeakMap<Page,string>(),
    sessionCreations: new Map<string, Promise<BrowserContextState>>(),
    closingContexts: new Map<string, Promise<void>>(),
    closingSessions: new Map<string, { ownerId: string; done: Promise<void> }>(),
    storageOperations: new Map<string, number>(),
    clearingProfiles: new Set<string>(),
    ownerLastUsed: new WeakMap<BrowserContext, number>(),
    actionLocks: new Map<string, Promise<void>>(),
    managedContexts: new WeakMap<BrowserContext, {
      transfers?: Awaited<ReturnType<typeof nativeOrdinaryLaunch>>["transfers"];
      ownerId: string; key: string; dispose?: () => Promise<void>; process: BrowserProcessOwner; reservation: BrowserReservation;
      pendingTabs: number; pagesUnderConstruction: Set<Page>; managedPages: WeakSet<Page>;
      tabReservations: Set<BrowserReservation>;
    }>(),
    cleanup: undefined as Promise<void> | undefined,
  };
}
// Browser storage routes run inside the Next bundle. They must not treat a
// profile opened (or retired) by server.mjs as an unrelated browser process.
const browserRuntime = globalThis as typeof globalThis & { __metisBrowserRegistry?: ReturnType<typeof createBrowserRegistry> };
const registry = browserRuntime.__metisBrowserRegistry ??= createBrowserRegistry();
const {
  persistentContexts, sessions, loginEntryOrigins, sessionCreations, closingContexts,
  closingSessions, storageOperations, clearingProfiles, ownerLastUsed, actionLocks, managedContexts,
} = registry;
const allowedAddressCache = new Map<string, { expiresAt: number }>();
const browserProfilesDir = path.join(config.dataDir, "browser-profiles");

function pruneEphemeralCaches(now = Date.now()) {
  for (const [key, entry] of recentBrowserHistory) {
    if (now - entry.ts > CACHE_TTL_MS) recentBrowserHistory.delete(key);
  }
  for (const [key, timestamp] of recentOriginAccess) {
    if (now - timestamp > CACHE_TTL_MS) recentOriginAccess.delete(key);
  }
  for (const [key, entry] of allowedAddressCache) {
    if (entry.expiresAt <= now) allowedAddressCache.delete(key);
  }
  for (const cache of [recentBrowserHistory, recentOriginAccess, allowedAddressCache]) {
    while (cache.size > MAX_EPHEMERAL_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }
}
const BROWSER_ACTION_QUEUE_TIMEOUT_MS = 90_000;
const BROWSER_ACTION_TIMEOUT_MS = 120_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        if (timer) clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (timer) clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function envList(name: string) {
  return (process.env[name] || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function sessionKey(ownerId: string, chatId: string) {
  return `${ownerId}:${chatId}`;
}

function isLocalhost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

async function assertAllowedUrl(rawUrl: string) {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Invalid browser URL");
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error("Only HTTP and HTTPS browser URLs are allowed");
  }

  const allowedHosts = envList("BROWSER_ALLOWED_HOSTS");
  const hostname = url.hostname.toLowerCase();
  if (!isLocalhost(hostname) && !allowedHosts.includes(hostname)) {
    if (url.protocol !== "https:") throw new Error("External browser targets must use HTTPS");
  }
  if (isLocalhost(hostname)) return url.toString();

  const cached = allowedAddressCache.get(hostname);
  if (!cached || cached.expiresAt <= Date.now()) {
    const addresses = await Promise.race([
      dns.lookup(hostname, { all: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Browser DNS lookup timed out")), 5_000)),
    ]);
    if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
      throw new Error("Browser target resolves to a private or unavailable network address");
    }
    allowedAddressCache.set(hostname, { expiresAt: Date.now() + 60_000 });
  }
  return url.toString();
}

function ownerHash(ownerId: string) {
  return crypto.createHash("sha256").update(ownerId).digest("hex");
}

function profilePath(ownerId: string) {
  return path.join(browserProfilesDir, ownerHash(ownerId));
}

function metadataPath(ownerId: string) {
  return path.join(browserProfilesDir, `${ownerHash(ownerId)}.json`);
}

function readMetadata(ownerId: string): Record<string, { lastAccess: string }> {
  try {
    const value = JSON.parse(fs.readFileSync(metadataPath(ownerId), "utf8")) as unknown;
    return value && typeof value === "object" ? value as Record<string, { lastAccess: string }> : {};
  } catch {
    return {};
  }
}

function writeMetadata(ownerId: string, metadata: Record<string, { lastAccess: string }>) {
  fs.mkdirSync(browserProfilesDir, { recursive: true, mode: 0o700 });
  const target = metadataPath(ownerId);
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(metadata)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, target);
  fs.chmodSync(browserProfilesDir, 0o700);
}

function recordOrigin(ownerId: string, rawUrl: string) {
  try {
    const origin = new URL(rawUrl).origin;
    if (origin === "null" || origin === "about:blank") return;
    const accessKey = `${ownerId}:${origin}`;
    const now = Date.now();
    if (now - (recentOriginAccess.get(accessKey) || 0) < 60_000) return;
    recentOriginAccess.set(accessKey, now);
    const metadata = readMetadata(ownerId);
    metadata[origin] = { lastAccess: new Date().toISOString() };
    writeMetadata(ownerId, metadata);
  } catch {
    // Browser navigation validation handles invalid URLs.
  }
}

async function reserveResource(kind: "context" | "tab") {
  try { return await browserBudget.reserve(kind); }
  catch (error) {
    if (!isBrowserCapacityError(error)) throw error;
    await cleanupBrowserSessions(true);
    return browserBudget.reserve(kind);
  }
}

function ordinaryContextKey(ownerId: string, chatId: string) {
  return ordinaryNativeEnabled() ? "\0ordinary:" + JSON.stringify([ownerId, chatId]) : ownerId;
}

async function getPersistentContext(ownerId: string, chatId?: string): Promise<BrowserContext> {
  const key = chatId === undefined ? ownerId : ordinaryContextKey(ownerId, chatId);
  const isolated = key !== ownerId;
  if (clearingProfiles.has(ownerId)) throw new BrowserCapacityError();
  const closing = closingContexts.get(key);
  if (closing) await closing;
  if (clearingProfiles.has(ownerId)) throw new BrowserCapacityError();
  const existing = persistentContexts.get(key);
  if (existing) return existing;
  const profile = profilePath(ownerId);
  const processOwner = new BrowserProcessOwner(isolated ? undefined : profile);
  const pending: Promise<BrowserContext> = (async () => {
    const reservation = await reserveResource("context");
    let context: BrowserContext | undefined;
    let transfers: Awaited<ReturnType<typeof nativeOrdinaryLaunch>>["transfers"] | undefined;
    let dispose: (() => Promise<void>) | undefined;
    try {
      processOwner.observeStartup();
      if (isolated) {
        const launch = await nativeOrdinaryLaunch(processOwner.arg, DEFAULT_VIEWPORT, path.join(config.dataDir, "file-uploads"));
        transfers = launch.transfers;
        context = launch.context;
        dispose = launch.dispose;
      } else {
        fs.mkdirSync(browserProfilesDir, { recursive: true, mode: 0o700 });
        context = await chromium.launchPersistentContext(profile, {
          headless: true, viewport: DEFAULT_VIEWPORT, timeout: 30_000, args: [processOwner.arg],
        });
      }
      await processOwner.finishStartup();
      if (isolated) await confirmOrdinarySandbox(context);
      if (!await closeBrowserResources(context.pages())) throw new Error("Restored browser tabs could not be closed.");
      if (!isolated) fs.chmodSync(profile, 0o700);
      const managed = {
        ownerId, key, dispose, transfers, process: processOwner, reservation, pendingTabs: 0,
        pagesUnderConstruction: new Set<Page>(), managedPages: new WeakSet<Page>(), tabReservations: new Set<BrowserReservation>(),
      };
      managedContexts.set(context, managed);
      ownerLastUsed.set(context, Date.now());
      const startedContext = context;
      await installRequestGuard(context);
      // Pages opened by the website were never addressable as Metis tabs.
      // Do not let them survive untracked or bypass global admission.
      context.on("page", page => {
        managed.pagesUnderConstruction.add(page);
        void disposeUnmanagedPages(key, startedContext);
      });
      context.on("close", () => { void retireBrowserContext(key, startedContext, pending).catch(logBrowserCleanupError); });
      const owners = registry.contextsByOwner.get(ownerId) ?? new Set<BrowserContext>();
      owners.add(context);
      registry.contextsByOwner.set(ownerId, owners);
      if (isolated) credentialCapableContexts.add(context);
      reservation.started();
      return context;
    } catch (error) {
      const confirmed = !context || await tryCloseBrowserResource(context);
      try {
        await dispose?.();
        await processOwner.reap(!confirmed);
        reservation.release();
      } catch (cleanupError) {
        // Block profile reuse until restart if closure cannot be confirmed.
        reservation.started();
        const blocked = Promise.reject<void>(cleanupError);
        void blocked.catch(logBrowserCleanupError);
        closingContexts.set(key, blocked);
      }
      if (isPlaywrightBrowserMissing(error)) {
        throw new Error("Playwright Chromium is not installed. Click Install browser or run: pnpm exec playwright install chromium");
      }
      throw error;
    }
  })();
  persistentContexts.set(key, pending);
  try { return await pending; }
  catch (error) {
    if (persistentContexts.get(key) === pending) persistentContexts.delete(key);
    throw error;
  }
}

function logBrowserCleanupError(error: unknown) {
  console.warn("[browser] Process closure was not confirmed:", error instanceof Error ? error.message : "unknown failure");
}

async function disposeUnmanagedPages(ownerId: string, context: BrowserContext) {
  const managed = managedContexts.get(context);
  if (!managed || managed.pendingTabs) return;
  const pages = Array.from(managed.pagesUnderConstruction);
  managed.pagesUnderConstruction.clear();
  if (!await closeBrowserResources(pages.filter(page => !managed.managedPages.has(page)))) {
    const record = persistentContexts.get(ownerId);
    if (record && !ownerHasBrowserSessions(ownerId)) await retireBrowserContext(ownerId, context, record).catch(logBrowserCleanupError);
  }
}

async function createManagedPage(ownerId: string, context: BrowserContext, booked?: BrowserReservation) {
  const managed = managedContexts.get(context)!;
  const reservation = booked ?? await reserveResource("tab");
  let ownerPages = 0;
  for (const active of registry.contextsByOwner.get(ownerId) ?? []) {
    ownerPages += active.pages().length + (managedContexts.get(active)?.pendingTabs ?? 0);
  }
  if (closingContexts.has(managed.key) || ownerPages >= MAX_OWNER_PAGES) {
    reservation.release();
    throw new BrowserCapacityError();
  }
  managed.pendingTabs++;
  try {
    const page = await context.newPage();
    if (page.isClosed()) throw new Error("Browser tab closed during startup.");
    managed.managedPages.add(page);
    managed.pagesUnderConstruction.delete(page);
    managed.tabReservations.add(reservation);
    page.once("close", () => { managed.tabReservations.delete(reservation); reservation.release(); });
    reservation.started();
    return page;
  } catch (error) {
    reservation.release();
    throw error;
  } finally {
    managed.pendingTabs--;
    void disposeUnmanagedPages(managed.key, context);
  }
}

async function installRequestGuard(page: Page | BrowserContext) {
  await page.route("**/*", async (route) => {
    try {
      await assertAllowedUrl(route.request().url());
      await route.continue();
    } catch {
      await route.abort("blockedbyclient");
    }
  });
}

// Tracks a session page so page-initiated navigations (links, redirects,
// JS router pushes) surface as live events even without an explicit action.
function attachPageEventTracking(page: Page, ownerId: string, chatId: string, tabId: string) {
  trackBrowserFileChooser(page);
  pageMeta.set(page, { ownerId, chatId, tabId });
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    const meta = pageMeta.get(page);
    if (!meta) return;
    const url = frame.url();
    const ts = Date.now();
    void page
      .title()
      .catch(() => "")
      .then((title) => {
        emitBrowserEvent({ type: "navigation", source: pageEventSource(page), ownerId: meta.ownerId, chatId: meta.chatId, tabId: meta.tabId, url, title, ts });
        void recordBrowserHistory(meta.ownerId, meta.chatId, meta.tabId, url, title);
      });
  });
}

async function createSession(ownerId: string, chatId: string) {
  // Reserve the first tab before starting a profile: at the global tab cap
  // a refused navigation must not leave a running, empty context behind.
  const booked = await reserveResource("tab");
  try {
    const context = await getPersistentContext(ownerId, chatId);
    const page = await createManagedPage(ownerId, context, booked);
    const state: BrowserContextState = {
      ownerId, chatId, context, tabs: new Map([["browser-1", page]]),
      activeTabId: "browser-1", lastUsed: Date.now(), downloads: new Set(),
    };
    attachSessionPage(state, "browser-1", page);
    sessions.set(sessionKey(ownerId, chatId), state);
    return state;
  } catch (error) {
    booked.release();
    throw error;
  }
}

function attachSessionPage(state: BrowserContextState, tabId: string, page: Page) {
  attachPageEventTracking(page, state.ownerId, state.chatId, tabId);
  page.on("download", download => {
    const pending = download.failure().catch(() => undefined).finally(() => state.downloads.delete(pending));
    state.downloads.add(pending);
  });
}

function lookupSession(ownerId: string, chatId: string) {
  const state = sessions.get(sessionKey(ownerId, chatId));
  return state && !closingContexts.has(ownerId) && !clearingProfiles.has(ownerId) && isContextAlive(state) ? state : undefined;
}

async function ensureSession(ownerId: string, chatId: string) {
  const key = sessionKey(ownerId, chatId);
  const current = lookupSession(ownerId, chatId);
  if (current) return current;
  const closing = closingSessions.get(key);
  if (closing) await closing.done;
  let pending = sessionCreations.get(key);
  if (!pending) {
    pending = createSession(ownerId, chatId).then(state => {
      if (sessionCreations.get(key) === pending) sessionCreations.delete(key);
      return state;
    }, async error => {
      if (sessionCreations.get(key) === pending) sessionCreations.delete(key);
      // Creation can fail after Chromium started (for example during newPage).
      const resourceKey = ordinaryContextKey(ownerId, chatId);
      const record = persistentContexts.get(resourceKey);
      if (record && !closingContexts.has(resourceKey) && !ownerHasBrowserSessions(resourceKey)) {
        const context = await record.catch(() => undefined);
        if (context && !ownerHasBrowserSessions(resourceKey)) {
          await retireBrowserContext(resourceKey, context, record).catch(logBrowserCleanupError);
        }
      }
      throw error;
    });
    sessionCreations.set(key, pending);
  }
  return pending;
}

function tabIdFor(state: BrowserContextState, requested?: string) {
  const tabId = requested && state.tabs.has(requested) ? requested : state.activeTabId;
  state.activeTabId = tabId;
  return tabId;
}

function frameUrlLabel(frame: Frame) {
  try {
    const url = new URL(frame.url());
    return `${url.origin}${url.pathname}`;
  } catch {
    return frame.url();
  }
}

function framesFor(page: Page, hint?: string): Frame[] {
  const frames = page.frames();
  const value = String(hint || "").trim();
  if (!value) return frames;
  if (value === "main") return [page.mainFrame()];
  if (/^\d+$/.test(value)) {
    const frame = frames[Number(value)];
    if (!frame) throw new Error(`Browser frame ${value} is no longer available`);
    return [frame];
  }
  const exact = frames.filter((frame) => frame.url() === value);
  if (exact.length) return exact;
  const partial = frames.filter((frame) => frame.url().includes(value));
  if (partial.length) return partial;
  throw new Error(`Browser frame not found: ${value}`);
}

async function findSelectorLocator(page: Page, selector: string, frameHint?: string): Promise<{ frame: Frame; locator: Locator }> {
  for (const frame of framesFor(page, frameHint)) {
    const locator = frame.locator(selector).first();
    if (await locator.count().catch(() => 0)) return { frame, locator };
  }
  throw new Error(`Browser selector not found in page or embedded frames: ${selector}`);
}

async function findTextLocator(page: Page, text: string, exact: boolean, frameHint?: string): Promise<{ frame: Frame; locator: Locator }> {
  for (const frame of framesFor(page, frameHint)) {
    const locator = frame.getByText(text, { exact }).first();
    if (await locator.count().catch(() => 0)) return { frame, locator };
  }
  throw new Error(`Browser text not found in page or embedded frames: ${text.slice(0, 120)}`);
}

async function waitForLocatorAcrossFrames(
  page: Page,
  options: { selector?: string; text?: string; exact?: boolean; frame?: string; timeout: number },
) {
  const candidates = framesFor(page, options.frame).map(async (frame) => {
    const locator = options.selector
      ? frame.locator(options.selector).first()
      : frame.getByText(options.text || "", { exact: options.exact !== false }).first();
    await locator.waitFor({ state: "visible", timeout: options.timeout });
    return { frame, locator };
  });
  try {
    return await Promise.any(candidates);
  } catch {
    throw new Error(options.selector
      ? `Timed out waiting for selector in page or embedded frames: ${options.selector}`
      : `Timed out waiting for text in page or embedded frames: ${(options.text || "").slice(0, 120)}`);
  }
}

import {BROWSER_CREDENTIAL_SELECTOR,screenshotPage} from "./browser-screenshot-policy";
import {ProtectedLoginError} from "../auth/protected-login-errors";
import {browserInputSecrets,browserUrlSecrets,retainBrowserSecrets} from "./browser-secure-input";
import {BROWSER_PUBLIC_URL_VALUE_SELECTOR,createBrowserTextRedactor} from "./browser-redaction";
export {BROWSER_CREDENTIAL_SELECTOR,screenshotPage} from "./browser-screenshot-policy";
// Preserve hidden-token redaction in DOM results. Retain credential values for
// subsequent text redaction, independently of screenshot capture.
export const BROWSER_SENSITIVE_SELECTOR = BROWSER_CREDENTIAL_SELECTOR + ', input[type="hidden"]';

async function redactBrowserText(page: Page, text: string) {
  return (await browserTextRedactor(page))(text);
}

async function browserTextRedactor(page: Page) {
  const secrets:string[]=[],urlSecrets:string[]=[];
  for (const frame of page.frames()) {
    try {
      const values=await frame.locator(BROWSER_SENSITIVE_SELECTOR).evaluateAll((elements,selectors)=>({
        all:elements.map(el=>"value" in el?String((el as HTMLInputElement).value||""):el.textContent||"").filter(Boolean),
        urlSecrets:elements.filter(el=>!el.matches(selectors.publicUrl)).map(el=>"value" in el?String((el as HTMLInputElement).value||""):el.textContent||"").filter(Boolean),
        credentials:elements.filter(el=>el.matches(selectors.credential)&&!el.matches(selectors.publicUrl)).map(el=>"value" in el?String((el as HTMLInputElement).value||""):el.textContent||"").filter(Boolean),
        identities:elements.filter(el=>el.matches(selectors.credential)&&el.matches(selectors.publicUrl)).map(el=>"value" in el?String((el as HTMLInputElement).value||""):el.textContent||"").filter(Boolean),
        navigation:elements.filter(el=>el.matches('input[type="hidden"]')&&el.matches(selectors.publicUrl)).map(el=>String((el as HTMLInputElement).value||"")).filter(Boolean),
      }),{credential:BROWSER_CREDENTIAL_SELECTOR,publicUrl:BROWSER_PUBLIC_URL_VALUE_SELECTOR});
      secrets.push(...values.all);urlSecrets.push(...values.urlSecrets);
      retainBrowserSecrets(page,values.credentials);
      retainBrowserSecrets(page,values.identities,true);
      retainBrowserSecrets(page,values.navigation,true);
    } catch { throw new Error('Browser content unavailable'); }
  }
  return createBrowserTextRedactor([...browserInputSecrets(page),...secrets],[...browserUrlSecrets(page),...urlSecrets]);
}

export async function collectFrameText(page: Page, mode: "text" | "snapshot", audience: "agent" | "user" = "agent") {
  const outputText = audience === "user" ? (text: string) => text : await browserTextRedactor(page);
  const chunks: string[] = [];
  let remaining = MAX_SNAPSHOT_LENGTH;
  const frames = page.frames();
  for (let index = 0; index < frames.length && remaining > 0; index += 1) {
    const frame = frames[index];
    const text = mode === "snapshot"
      ? await frame.locator("body").ariaSnapshot().catch(() => frame.locator("body").innerText().catch(() => ""))
      : await frame.locator("body").innerText().catch(() => "");
    const clean = outputText(text).trim();
    if (!clean) continue;
    const header = frames.length > 1 ? `--- frame ${index}: ${outputText(frameUrlLabel(frame))} ---\n` : "";
    const chunk = `${header}${clean}`.slice(0, remaining);
    chunks.push(chunk);
    remaining -= chunk.length + 2;
  }
  return chunks.join("\n\n").slice(0, MAX_SNAPSHOT_LENGTH);
}

function browserFormStateExpression(audience: "agent" | "user") {
  return String.raw`(() => {
  const ownerView = ${audience === "user"};
  const cssPath = (element) => {
    if (element.id) return '#' + CSS.escape(element.id);
    const parts = [];
    let current = element;
    while (current && current !== document.documentElement && parts.length < 7) {
      let part = current.tagName.toLowerCase();
      const name = current.getAttribute('name');
      if (name) {
        part += '[name="' + CSS.escape(name) + '"]';
        parts.unshift(part);
        break;
      }
      const parentElement = current.parentElement;
      if (parentElement) {
        const sameTag = Array.from(parentElement.children).filter((child) => child.tagName === current.tagName);
        if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(current) + 1) + ')';
      }
      parts.unshift(part);
      current = parentElement;
      if (current === document.body) {
        parts.unshift('body');
        break;
      }
    }
    return parts.join(' > ');
  };
  const elements = Array.from(document.querySelectorAll(
    'input, textarea, select, button, a[href], [role="radio"], [role="checkbox"], [role="button"], [contenteditable="true"], [draggable="true"], [tabindex]:not([tabindex="-1"])'
  )).slice(0, 500);
  const sensitive = (element) => element.type === "hidden" || element.matches(${JSON.stringify(BROWSER_CREDENTIAL_SELECTOR)});
  // Field values are concealed here; cross-frame text and URL redaction runs
  // once on the complete result through the shared browser text redactor.
  return {
    text: (document.body && document.body.innerText || '').slice(0, 60000),
    controls: elements.map((element) => {
      const id = element.id || undefined;
      const name = element.name || undefined;
      const closestLabel = element.closest('label') && element.closest('label').innerText.trim() || undefined;
      const explicitLabel = id
        ? (document.querySelector('label[for="' + CSS.escape(id) + '"]')?.innerText || '').trim() || undefined
        : undefined;
      const options = element instanceof HTMLSelectElement
        ? Array.from(element.options).map((option) => ({ value: option.value, text: option.text, selected: option.selected }))
        : undefined;
      return {
        tag: element.tagName.toLowerCase(),
        type: element.type || undefined,
        role: element.getAttribute('role') || undefined,
        id,
        name,
        selector: cssPath(element),
        label: (explicitLabel || closestLabel || (element.innerText || '').trim().slice(0, 500)) || undefined,
        placeholder: element.placeholder || undefined,
        ariaLabel: element.getAttribute('aria-label') || undefined,
        value: !ownerView && (element.type === 'hidden' || sensitive(element)) ? '[REDACTED]' : ('value' in element ? String(element.value ?? '') : undefined),
        checked: typeof element.checked === 'boolean' ? element.checked : undefined,
        disabled: 'disabled' in element ? Boolean(element.disabled) : undefined,
        visible: element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0 && !['hidden', 'collapse'].includes(getComputedStyle(element).visibility),
        options,
      };
    }),
  };
})()`;
}
export const BROWSER_FORM_STATE_EXPRESSION = browserFormStateExpression("agent");

export async function collectFormState(page: Page, audience: "agent" | "user" = "agent"): Promise<{ text: string; controls: BrowserFormControl[] }> {
  const controls: BrowserFormControl[] = [];
  const textChunks: string[] = [];
  const frames = page.frames();
  for (let frameIndex = 0; frameIndex < frames.length && controls.length < 500; frameIndex += 1) {
    const frame = frames[frameIndex];
    const frameState = await frame.evaluate(browserFormStateExpression(audience)).catch(() => ({ text: '', controls: [] })) as {
      text: string;
      controls: Array<Omit<BrowserFormControl, 'index' | 'frame' | 'frameUrl'>>;
    };
    if (frameState.text.trim()) {
      const header = frames.length > 1 ? `--- frame ${frameIndex}: ${frameUrlLabel(frame)} ---\n` : '';
      textChunks.push(`${header}${frameState.text.trim()}`);
    }
    for (const control of frameState.controls) {
      if (controls.length >= 500) break;
      controls.push({
        ...control,
        index: controls.length,
        frame: String(frameIndex),
        frameUrl: frameUrlLabel(frame),
      });
    }
  }
  if (audience === "user") return {text:textChunks.join("\n\n").slice(0,60_000),controls};
  // A frame may echo a password from another frame. Redact the whole serialized
  // result against every frame, including labels, selectors and frame URLs.
  const redact=await browserTextRedactor(page);
  const scrub=(value:unknown):unknown=>typeof value==='string'?redact(value):Array.isArray(value)?value.map(scrub):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,scrub(item)])):value;
  return scrub({text:textChunks.join('\n\n').slice(0,60_000),controls}) as {text:string;controls:BrowserFormControl[]};
}

async function pageInfo(state: BrowserContextState, tabId: string, audience: "agent" | "user" = "agent") {
  const page = state.tabs.get(tabId)!;
  const url = page.url();
  const faviconHref = await withTimeout(
    page.evaluate(() => document.querySelector('link[rel~="icon"]')?.getAttribute("href") ?? null),
    5_000,
    "Timed out reading browser page metadata",
  ).catch(() => null);
  let favicon: string | undefined;
  if (faviconHref) {
    try {
      favicon = new URL(faviconHref, url).toString();
    } catch {
      favicon = undefined;
    }
  } else if (url && url !== "about:blank") {
    try { favicon = `${new URL(url).origin}/favicon.ico`; } catch { /* No web origin. */ }
  }
  const outputText = audience === "user" ? (text: string) => text : await browserTextRedactor(page);
  return {
    id: tabId,
    url: outputText(url),
    title: outputText(await withTimeout(page.title(), 5_000, "Timed out reading browser page title").catch(() => "New tab")),
    favicon: favicon ? outputText(favicon) : undefined,
  };
}

async function resultFor(state: BrowserContextState, tabId: string, audience: "agent" | "user" = "agent"): Promise<BrowserResult> {
  const page = state.tabs.get(tabId)!;
  const tabs = await Promise.all([...state.tabs.keys()].map(id => pageInfo(state, id, audience)));
  const info = tabs.find(tab => tab.id === tabId)!;
  return {
    sessionId: sessionKey(state.ownerId, state.chatId),
    tabId,
    activeTabId: state.activeTabId,
    url: info.url,
    title: info.title,
    tabs,
    viewport: state.context.pages().find((candidate) => candidate === page)?.viewportSize() || { width: 1280, height: 800 },
  };
}

// Advisory chat context is used by references/providers: never persist owner-only output.
export async function getBrowserAgentContext(ownerId: string, chatId: string) {
  const state = lookupSession(ownerId, chatId);
  if (!state) throw new Error("Browser session required");
  return resultFor(state, state.activeTabId);
}

// Trusted server-to-broker routing only. Agent-visible pageInfo stays redacted.
// Only the trusted browser launcher may admit contexts here after establishing
// per-chat ephemeral storage, sandbox and private-network denial. The existing
// owner-persistent launcher does not satisfy those invariants.
const credentialCapableContexts = registry.credentialCapableContexts;
import {ordinaryLogin} from "./ordinary-login-adapter";
import type {CredentialField} from "./browser-secure-input";
export function prepareOrdinaryBrowserLogin(owner:string,chat:string,action:{tabId?:string;fields?:CredentialField[];selector?:string;usernameSelector?:string;emailSelector?:string;credentialId?:string;replace?:boolean}){
 return runChatAction(sessionKey(owner,chat),async()=>{
  const state=lookupSession(owner,chat),tabId=action.tabId??state?.activeTabId,page=tabId&&state?.tabs.get(tabId);
  if(!state||!tabId||!page||page.isClosed())throw new ProtectedLoginError("login_target_unavailable");
  if(!credentialCapableContexts.has(page.context()))throw new ProtectedLoginError("isolation_required");
  return ordinaryLogin.prepare(owner,chat,tabId,page,()=>{
    if(lookupSession(owner,chat)!==state || state.tabs.get(tabId)!==page || page.isClosed())return false;
    state.lastUsed=Date.now();ownerLastUsed.set(state.context,state.lastUsed);return true;
  },action,fn=>runChatAction(sessionKey(owner,chat),fn));
 });
}
export function getBrowserLoginContext(ownerId:string,chatId:string,requestedTabId?:string) {
  const url=getBrowserLoginTarget(ownerId,chatId,requestedTabId);
  const state=sessions.get(sessionKey(ownerId,chatId))!;
  const page=state.tabs.get(requestedTabId||state.activeTabId)!;
  const entryOrigin=loginEntryOrigins.get(page);
  return {url,...(entryOrigin?{entryOrigin}:{})};
}
export function getBrowserLoginTarget(ownerId: string, chatId: string, requestedTabId?: string) {
  if (!ownerId || !chatId) throw new ProtectedLoginError("login_target_unavailable");
  const state = lookupSession(ownerId, chatId);
  const page = state?.tabs.get(requestedTabId || state.activeTabId);
  if (!page || page.isClosed() || page.url() === "about:blank") throw new ProtectedLoginError("login_target_unavailable");
  return page.url();
}

export async function captureBrowserFrame(
  ownerId: string,
  chatId: string,
  requestedTabId?: string,
  quality = 70,
  includeMetadata = true,
) {
  const state = lookupSession(ownerId, chatId);
  if (!state) return null;
  const tabId = requestedTabId && state.tabs.has(requestedTabId) ? requestedTabId : state.activeTabId;
  const page = state.tabs.get(tabId)!;
  const url = page.url();
  try {
    const tabs = includeMetadata ? await Promise.all([...state.tabs.keys()].map(id => pageInfo(state, id, "user"))) : [];
    const data = await screenshotPage(page, { type: "jpeg", quality: Math.max(35, Math.min(90, quality)) });
    if (lookupSession(ownerId, chatId) !== state) return null;
    return {
      tabId, activeTabId: state.activeTabId, tabs, url: url === "about:blank" ? "" : url,
      title: tabs.find(tab => tab.id === tabId)?.title || "", viewport: page.viewportSize() || DEFAULT_VIEWPORT, data,
    };
  } catch (error) {
    if (lookupSession(ownerId, chatId) !== state) return null;
    throw error;
  }
}

export async function setBrowserViewport(
  ownerId: string,
  chatId: string,
  width: number,
  height: number,
) {
  const state = lookupSession(ownerId, chatId);
  if (!state) return null;
  const nextWidth = Math.max(320, Math.min(2560, Math.round(width) || DEFAULT_VIEWPORT.width));
  const nextHeight = Math.max(240, Math.min(1600, Math.round(height) || DEFAULT_VIEWPORT.height));
  try {
    await Promise.all([...state.tabs.values()].map(page => {
      const current = page.viewportSize();
      return current?.width === nextWidth && current.height === nextHeight ? undefined : page.setViewportSize({width:nextWidth,height:nextHeight});
    }));
  } catch (error) {
    if (lookupSession(ownerId, chatId) !== state) return null;
    throw error;
  }
  return { width: nextWidth, height: nextHeight };
}

async function performBrowserActionUnlocked(ownerId: string, chatId: string, action: BrowserAction): Promise<BrowserResult> {
  if (!ownerId || !chatId) throw new Error("Browser actions require an authenticated user and chat");
  const existing = lookupSession(ownerId, chatId);
  const mayCreate = ["navigate", "new_tab", "select_tab", "batch"].includes(action.action);
  if (!existing && !mayCreate) throw new BrowserInactiveError();
  const state = existing ?? await ensureSession(ownerId, chatId);
  state.lastUsed = Date.now();
  // source is assigned by the authenticated app boundary, never by MCP arguments.
  const audience = action.source === "user" ? "user" : "agent";
  let tabId: string;
  let page: Page;

  if (action.action === "new_tab" && existing) {
    if (state.tabs.size >= MAX_TABS) throw new Error(`A browser session can have at most ${MAX_TABS} tabs`);
    tabId = `browser-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    page = await createManagedPage(ownerId, state.context);
    attachSessionPage(state, tabId, page);
    state.tabs.set(tabId, page);
    state.activeTabId = tabId;
  } else {
    if (["upload_files", "drop_files", "upload_file", "download"].includes(action.action) && action.tabId && !state.tabs.has(action.tabId)) {
      throw new Error("The browser tab for this upload was closed.");
    }
    tabId = tabIdFor(state, action.tabId);
    page = state.tabs.get(tabId)!;
  }
  markPageActivity(page, actionSource(action));

  if (action.action === "batch") {
    const steps = Array.isArray(action.steps) ? action.steps.slice(0, 100) : [];
    if (!steps.length) throw new Error("browser batch requires at least one step");
    const batch: NonNullable<BrowserResult["batch"]> = [];
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      if (!step?.action || step.action === "batch") throw new Error(`Invalid browser batch step ${index}`);
      try {
        await performBrowserActionUnlocked(ownerId, chatId, {
          ...step,
          tabId: step.tabId || state.activeTabId,
          includeScreenshot: false,
          includeSnapshot: false,
          source: actionSource(action),
          internalFast: true,
        });
        batch.push({ index, action: step.action, ok: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Browser batch step failed";
        batch.push({ index, action: step.action, ok: false, error: message });
        const failed = await resultFor(state, state.activeTabId, audience);
        failed.batch = batch;
        if (action.includeSnapshot) {
          const activePage = state.tabs.get(state.activeTabId)!;
          failed.snapshot = await collectFrameText(activePage, "snapshot", audience);
        }
        return failed;
      }
    }
    const completed = await resultFor(state, state.activeTabId, audience);
    completed.batch = batch;
    if (action.includeSnapshot) {
      const activePage = state.tabs.get(state.activeTabId)!;
      completed.snapshot = await collectFrameText(activePage, "snapshot", audience);
    }
    emitBrowserEvent({ type: "action", source: actionSource(action), ownerId, chatId, tabId: completed.tabId, url: completed.url, title: completed.title, action: action.action, ts: Date.now() });
    return completed;
  }

  if (action.action === "close_tab") {
    if (state.tabs.size <= 1) throw new Error("The last browser tab cannot be closed");
    await page.close();
    state.tabs.delete(tabId);
    tabId = [...state.tabs.keys()][0];
    state.activeTabId = tabId;
    page = state.tabs.get(tabId)!;
  } else if (action.action === "select_tab") {
    state.activeTabId = tabId;
  } else if (action.action === "navigate") {
    if (!action.url) throw new Error("A URL is required");
    await page.evaluate(() => window.stop()).catch(() => undefined);
    const target=await assertAllowedUrl(action.url);
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const entry=new URL(target);
    if(entry.protocol==="https:"&&!entry.username&&!entry.password&&!entry.port)loginEntryOrigins.set(page,entry.origin);
    else loginEntryOrigins.delete(page);
    if (!credentialCapableContexts.has(page.context())) recordOrigin(ownerId, page.url());
  } else if (action.action === "back") {
    await page.goBack({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null);
  } else if (action.action === "forward") {
    await page.goForward({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => null);
  } else if (action.action === "reload") {
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
  } else if (action.action === "click") {
    const timeout = Math.max(250, Math.min(Number(action.timeoutMs) || 10_000, 30_000));
    if (action.selector) {
      const { locator } = await findSelectorLocator(page, action.selector, action.frame);
      await locator.click({ timeout, noWaitAfter: true });
    } else if (typeof action.text === "string" && action.text.trim()) {
      const { locator } = await findTextLocator(page, action.text, action.exact !== false, action.frame);
      await locator.click({ timeout, noWaitAfter: true });
    } else if (Number.isFinite(action.x) && Number.isFinite(action.y)) await page.mouse.click(action.x!, action.y!);
    else throw new Error("A selector, text, or x/y coordinates are required for click");
    await emitPointerEvent(ownerId, chatId, tabId, page, "click", action.text?.slice(0, 80), { x: action.x, y: action.y }, action.selector);
  } else if (action.action === "type") {
    if (typeof action.text !== "string") throw new Error("Text is required");
    if (action.selector) {
      const { locator: target } = await findSelectorLocator(page, action.selector, action.frame);
      await target.scrollIntoViewIfNeeded();
      await target.fill(action.text);
    } else {
      await page.keyboard.insertText(action.text);
    }
    await emitPointerEvent(ownerId, chatId, tabId, page, "type", action.text.slice(0, 40), undefined, action.selector);
  } else if (action.action === "press") {
    if (!action.key) throw new Error("A key is required");
    await page.keyboard.press(action.key);
  } else if (action.action === "scroll") {
    const deltaY = Number(action.deltaY) || 600;
    if (action.frame) {
      const frame = framesFor(page, action.frame)[0];
      await frame.evaluate((amount) => window.scrollBy(0, amount), deltaY);
    } else {
      await page.mouse.wheel(0, deltaY);
    }
    await emitPointerEvent(ownerId, chatId, tabId, page, "scroll", `Δy ${deltaY}`);
  } else if (action.action === "resize") {
    const width = Math.max(320, Math.min(Number(action.width) || DEFAULT_VIEWPORT.width, 2560));
    const height = Math.max(240, Math.min(Number(action.height) || DEFAULT_VIEWPORT.height, 1600));
    await page.setViewportSize({ width, height });
  } else if (action.action === "drag") {
    if (!action.selector || !action.targetSelector) throw new Error("source selector and target selector are required for drag");
    let source: Locator | null = null;
    let target: Locator | null = null;
    for (const frame of framesFor(page, action.frame)) {
      const candidateSource = frame.locator(action.selector).first();
      const candidateTarget = frame.locator(action.targetSelector).first();
      if (await candidateSource.count().catch(() => 0) && await candidateTarget.count().catch(() => 0)) {
        source = candidateSource;
        target = candidateTarget;
        break;
      }
    }
    if (!source || !target) throw new Error("Drag source and target were not found in the same page frame");
    await source.scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();
    await source.dragTo(target, { timeout: 15_000 });
    await emitPointerEvent(ownerId, chatId, tabId, page, "drag", undefined, undefined, action.targetSelector);
  } else if (action.action === "hover") {
    if (!action.selector) throw new Error("A selector is required for hover");
    const { locator } = await findSelectorLocator(page, action.selector, action.frame);
    await locator.hover({ timeout: 10_000 });
    await emitPointerEvent(ownerId, chatId, tabId, page, "hover", undefined, undefined, action.selector);
  } else if (action.action === "select_option") {
    if (!action.selector || typeof action.value !== "string") throw new Error("A selector and value are required for select_option");
    const { locator } = await findSelectorLocator(page, action.selector, action.frame);
    await locator.selectOption(action.value, { timeout: 10_000 });
  } else if (action.action === "wait_for") {
    const timeout = Math.max(250, Math.min(Number(action.timeoutMs) || 5_000, 30_000));
    if (action.selector || (typeof action.text === "string" && action.text.trim())) {
      await waitForLocatorAcrossFrames(page, { selector: action.selector, text: action.text, exact: action.exact, frame: action.frame, timeout });
    } else {
      throw new Error("wait_for requires a selector or text");
    }
  } else if (action.action === "upload_files" || action.action === "drop_files") {
    if (action.url && action.url !== page.url()) throw new Error("The browser page changed while uploading. Choose the files again on the intended page.");
    const transfer = managedContexts.get(state.context)?.transfers;
    if (transfer) for (const file of browserUploadFiles(ownerId, action.uploadIds)) await transfer.stage(file.path, true);
    await uploadBrowserFiles(page, ownerId, action.uploadIds,
      action.action === "drop_files" ? { x: action.x!, y: action.y! } : undefined);
  } else if (action.action === "upload_file") {
    if (!action.selector || Boolean(action.downloadId) === Boolean(action.filePath)) throw Error("Choose one file path or retained download ID.");
    const transfer = managedContexts.get(state.context)?.transfers;
    let selected: string;
    if (action.downloadId) {
      if (!transfer || !state.retainedDownloadIds?.has(action.downloadId)) throw Error("Download unavailable in this browser session.");
      // Being a valid owner upload is not enough: the live owner/chat browser must
      // itself have received the download. Never translate a caller-supplied path.
      const [file] = browserUploadFiles(ownerId,[action.downloadId]);
      selected = await transfer.stage(file.path,true);
    } else {
      const local = path.resolve(String(action.filePath));
      const identity = transfer ? getUserExecutionIdentity(ownerId) : undefined;
      if (transfer && !identity?.uid) throw Error("Select an uploaded file or use a mapped non-root workspace.");
      const workspace = path.resolve(identity?.workspaceRoot ?? getUserAgentCwd(ownerId));
      const relative = path.relative(workspace,local);
      if (relative.startsWith("..") || path.isAbsolute(relative)) throw Error("Browser uploads must use a file inside the agent workspace.");
      if (!transfer && !fs.existsSync(local)) throw Error("Upload not found.");
      selected = transfer ? await transfer.stage(local,false,identity) : local;
    }
    const { locator } = await findSelectorLocator(page,action.selector,action.frame);
    await locator.setInputFiles(selected,{timeout:15_000});
  } else if (action.action === "download") {
    if (!action.selector) throw new Error("A selector is required for download");
    const { locator } = await findSelectorLocator(page, action.selector, action.frame);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15_000 }),
      locator.click({ timeout: 15_000 }),
    ]);
    const filename = download.suggestedFilename();
    if (!filename || filename !== path.basename(filename) || filename === "." || filename === "..") throw Error("Invalid browser download.");
    const transfer = managedContexts.get(state.context)?.transfers;
    let saved: {downloadPath:string;downloadFilename:string;downloadId?:string;downloadUrl?:string;downloadBytes?:number};
    if (transfer && !action.downloadPath) {
      const file = await download.path();
      if (!file) throw Error("Browser download did not complete.");
      const fd = transfer.openDownload(file);
      try { saved = await retainBrowserDownload(ownerId,fd,filename); } finally { fs.closeSync(fd); }
      const ids = state.retainedDownloadIds ??= new Set();
      ids.add(saved.downloadId!);
      if (ids.size > 64) ids.delete(ids.values().next().value!);
    } else {
      const directory = action.downloadPath || action.downloadWorkspaceHint || getUserAgentCwd(ownerId);
      const destination = path.join(directory,filename);
      if (transfer) {
        const file = await download.path();
        if (!file) throw Error("Browser download did not complete.");
        await transfer.save(file,destination,getUserExecutionIdentity(ownerId));
      } else await download.saveAs(destination);
      saved = {downloadPath:destination, downloadFilename:filename};
    }
    const downloadResult = { ...(await resultFor(state, tabId, audience)), ...saved };
    emitBrowserEvent({ type: "action", source: actionSource(action), ownerId, chatId, tabId, url: downloadResult.url, title: downloadResult.title, action: action.action, ts: Date.now() });
    return downloadResult;
  }

  if (action.internalFast) {
    const fastResult = {
      sessionId: sessionKey(state.ownerId, state.chatId),
      tabId,
      activeTabId: state.activeTabId,
      url: page.url(),
      title: "",
      tabs: [],
      viewport: page.viewportSize() || DEFAULT_VIEWPORT,
    };
    emitBrowserEvent({
      type: "action", source: actionSource(action), ownerId, chatId, tabId,
      url: fastResult.url, title: "", action: action.action, ts: Date.now(),
    });
    return fastResult;
  }

  if (!credentialCapableContexts.has(page.context())) recordOrigin(ownerId, page.url());
  const result = await resultFor(state, tabId, audience);
  if (action.action === "form_state") {
    result.form = await collectFormState(page, audience);
  }
  // Direct browser UI calls retain automatic frames. Agent/MCP calls set
  // includeScreenshot=false and request an explicit screenshot only when visual
  // reasoning is actually needed, avoiding base64+JPEG work after every click.
  const SCREENSHOT_ACTIONS = ["screenshot", "navigate", "click", "type", "reload", "back", "forward", "select_tab", "scroll", "resize", "drag", "select_option", "upload_file", "upload_files", "drop_files"];
  if (SCREENSHOT_ACTIONS.includes(action.action) && action.includeScreenshot !== false) {
    result.screenshot = (await screenshotPage(page, { type: "jpeg", quality: 60 })).toString("base64");
  }
  if (action.action === "snapshot") {
    result.snapshot = await collectFrameText(page, "snapshot", audience);
  }
  if (action.action === "extract_text") {
    result.snapshot = await collectFrameText(page, "text", audience);
  }
  if (action.includeSnapshot && !result.snapshot) {
    result.snapshot = await collectFrameText(page, "snapshot", audience);
  }

  emitBrowserEvent({ type: "action", source: actionSource(action), ownerId, chatId, tabId, url: result.url, title: result.title, action: action.action, ts: Date.now() });
  if (result.screenshot) {
    emitBrowserEvent({ type: "screenshot", source: actionSource(action), ownerId, chatId, tabId, url: result.url, title: result.title, screenshot: result.screenshot, ts: Date.now() });
  }
  return result;
}

function runChatAction<T>(key: string, run: () => Promise<T>) {
  const previous = actionLocks.get(key) || Promise.resolve();
  const operation = withTimeout(previous, BROWSER_ACTION_QUEUE_TIMEOUT_MS,
    "A previous browser action exceeded the queue wait limit.").then(run);
  // The caller's timeout is not cancellation. Release the lock only when the
  // underlying action (including download/save) has actually settled.
  const gate = previous.then(() => operation).then(() => undefined, () => undefined);
  actionLocks.set(key, gate);
  void gate.then(() => { if (actionLocks.get(key) === gate) actionLocks.delete(key); });
  return withTimeout(operation, BROWSER_ACTION_TIMEOUT_MS, "Browser action exceeded the execution time limit.");
}

export async function performBrowserAction(ownerId: string, chatId: string, action: BrowserAction): Promise<BrowserResult> {
  const key = sessionKey(ownerId, chatId);
  return runChatAction(key, async () => {
    const state = sessions.get(key);
    if (state && !isContextAlive(state)) await closeSessionUnlocked(state);
    try { return await performBrowserActionUnlocked(ownerId, chatId, action); }
    catch (error) {
      if (isBrowserCapacityError(error) || error instanceof BrowserInactiveError || error instanceof ProtectedLoginError
        || error instanceof Error && error.message.startsWith("Playwright Chromium is not installed.")) throw error;
      throw new Error("Browser action failed", {cause:error});
    } finally {
      const current = sessions.get(key);
      if (current) current.lastUsed = Date.now();
    }
  });
}

function isContextAlive(state: BrowserContextState) {
  try {
    const browser = (state.context as unknown as { browser?: () => { isConnected?: () => boolean } | undefined }).browser?.();
    if (browser && typeof browser.isConnected === "function" && !browser.isConnected()) return false;
  } catch {
    // Browser handle already gone — treat as dead.
    return false;
  }
  // Pages belonging to a dead context also fail on access; probe the cheapest call.
  try {
    const page = state.tabs.get(state.activeTabId);
    if (page && page.isClosed()) return false;
  } catch {
    return false;
  }
  return true;
}

function ownerHasBrowserSessions(ownerId: string) {
  if (ownerId.startsWith("\0ordinary:")) {
    const [owner, chat] = JSON.parse(ownerId.slice("\0ordinary:".length)) as [string,string];
    const key = sessionKey(owner,chat);
    return sessions.has(key) || sessionCreations.has(key) || closingSessions.has(key);
  }
  return Boolean(storageOperations.get(ownerId))
    || [...sessions.values()].some(state => state.ownerId === ownerId)
    || [...closingSessions.values()].some(state => state.ownerId === ownerId)
    || [...sessionCreations.keys()].some(key => key.startsWith(`${ownerId}:`));
}

function forgetBrowserSession(state: BrowserContextState) {
  const key = sessionKey(state.ownerId, state.chatId);
  if (sessions.get(key) !== state) return;
  sessions.delete(key);
  browserEvents.emit("browser-session-inactive", { ownerId: state.ownerId, chatId: state.chatId });
}

function retireBrowserContext(ownerId: string, context: BrowserContext, record: Promise<BrowserContext>) {
  const existing = closingContexts.get(ownerId);
  if (existing) return existing;
  if (persistentContexts.get(ownerId) !== record) return Promise.resolve();
  const managed = managedContexts.get(context)!;
  const closing = Promise.resolve().then(async () => {
    const closed = await tryCloseBrowserResource(context);
    credentialCapableContexts.delete(context);
    await managed.dispose?.();
    await managed.process.reap(!closed);
    const owners = registry.contextsByOwner.get(managed.ownerId);
    owners?.delete(context);
    if (!owners?.size) registry.contextsByOwner.delete(managed.ownerId);
    for (const reservation of managed.tabReservations) reservation.release();
    managed.tabReservations.clear();
    managed.reservation.release();
    if (persistentContexts.get(ownerId) === record) persistentContexts.delete(ownerId);
    if (closingContexts.get(ownerId) === closing) closingContexts.delete(ownerId);
  });
  // Install the barrier before invalidating sessions or calling close().
  closingContexts.set(ownerId, closing);
  for (const state of sessions.values()) {
    if (state.context === context) forgetBrowserSession(state);
  }
  return closing;
}

function closeSessionUnlocked(state: BrowserContextState): Promise<void> {
  const key = sessionKey(state.ownerId, state.chatId);
  const existing = closingSessions.get(key);
  if (existing) return existing.done;
  if (state.downloads.size) return Promise.reject(new Error("A browser download is still in progress. Try again when it finishes."));
  const done = Promise.resolve().then(async () => {
    const resourceKey = managedContexts.get(state.context)!.key;
    const record = persistentContexts.get(resourceKey);
    if (resourceKey !== state.ownerId && record) return retireBrowserContext(resourceKey, state.context, record);
    const sameOwnerStillUsingBrowser = () => [...sessions.values()].some(session => session.ownerId === state.ownerId)
      || [...sessionCreations.keys()].some(id => id.startsWith(`${state.ownerId}:`))
      || Boolean(storageOperations.get(state.ownerId))
      || [...closingSessions].some(([id, closing]) => id !== key && closing.ownerId === state.ownerId);
    if (record && !sameOwnerStillUsingBrowser()) {
      await retireBrowserContext(state.ownerId, state.context, record);
      return;
    }
    const closed = await closeBrowserResources(state.tabs.values());
    if (closingSessions.get(key)?.done === done) closingSessions.delete(key);
    if (record && !sameOwnerStillUsingBrowser()) await retireBrowserContext(state.ownerId, state.context, record);
    else if (!closed) console.warn("[browser] Tab closure deferred until its context is idle");
  }).finally(() => { if (closingSessions.get(key)?.done === done) closingSessions.delete(key); });
  closingSessions.set(key, { ownerId: state.ownerId, done });
  forgetBrowserSession(state);
  return done;
}

export async function closeBrowserSession(ownerId: string, chatId: string) {
  const key = sessionKey(ownerId, chatId);
  await runChatAction(key, async () => {
    const state = sessions.get(key);
    if (state) await closeSessionUnlocked(state);
    else await closingSessions.get(key)?.done;
  });
}

export function cleanupBrowserSessions(pressure = false): Promise<void> {
  if (registry.cleanup) return registry.cleanup;
  const cleanup = (async () => {
    pruneEphemeralCaches();
    const cutoff = Date.now() - (pressure ? PRESSURE_IDLE_MS : SESSION_IDLE_MS);
    const ready = [...sessions.entries()].filter(([key, state]) =>
      state.lastUsed <= cutoff && !state.downloads.size && !actionLocks.has(key));
    await Promise.allSettled(ready.map(([,state]) => closeSessionUnlocked(state)));
    await Promise.allSettled([...persistentContexts.entries()].map(async ([ownerId, record]) => {
      if (closingContexts.has(ownerId) || ownerHasBrowserSessions(ownerId)) return;
      const context = await record;
      if (!ownerHasBrowserSessions(ownerId) && (ownerLastUsed.get(context) ?? 0) <= cutoff) {
        await retireBrowserContext(ownerId, context, record);
      }
    }));
  })().finally(() => { if (registry.cleanup === cleanup) registry.cleanup = undefined; });
  registry.cleanup = cleanup;
  return cleanup;
}

export type BrowserStorageCookie = {
  name: string;
  domain: string;
  path: string;
  expires: number;
  size: number;
};

export type BrowserStorageEntry = { key: string; value: string };

export type BrowserStorageOrigin = {
  origin: string;
  storageTypes: string[];
  lastAccess?: string;
  sizeBytes: number;
  cookies: BrowserStorageCookie[];
  localStorage: BrowserStorageEntry[];
  sessionStorage: BrowserStorageEntry[];
};

function storageOriginMatches(rawOrigin: string, hostname: string) {
  try {
    return new URL(rawOrigin).hostname === hostname;
  } catch {
    return false;
  }
}

function cookieSize(cookie: { name: string; value: string; domain: string; path: string }) {
  return Buffer.byteLength(`${cookie.name}=${cookie.value}; Domain=${cookie.domain}; Path=${cookie.path}`, "utf8");
}

async function readPageStorage(page: Page) {
  return page.evaluate(async () => {
    const entries = (storage: Storage) => Array.from({ length: storage.length }, (_, index) => {
      const key = storage.key(index) || "";
      return { key, value: storage.getItem(key) || "" };
    });
    const estimate = navigator.storage?.estimate
      ? await navigator.storage.estimate().catch(() => undefined)
      : undefined;
    return {
      localStorage: entries(localStorage),
      sessionStorage: entries(sessionStorage),
      usage: typeof estimate?.usage === "number" ? estimate.usage : 0,
    };
  });
}

function originForCookie(cookie: { domain: string }, origins: Iterable<string>) {
  const hostname = cookie.domain.replace(/^\\./, "");
  return [...origins].find((candidate) => storageOriginMatches(candidate, hostname)) || `https://${hostname}`;
}

async function useStorageContext<T>(ownerId: string, operation: (context: BrowserContext) => Promise<T>) {
  storageOperations.set(ownerId, (storageOperations.get(ownerId) ?? 0) + 1);
  let context: BrowserContext | undefined;
  try {
    context = await getPersistentContext(ownerId);
    return await operation(context);
  } finally {
    if (context) ownerLastUsed.set(context, Date.now());
    const remaining = (storageOperations.get(ownerId) ?? 1) - 1;
    if (remaining) storageOperations.set(ownerId, remaining);
    else storageOperations.delete(ownerId);
  }
}

export function listBrowserStorage(ownerId: string): Promise<BrowserStorageOrigin[]> {
  return useStorageContext(ownerId, context => listStorageInContext(ownerId, context));
}

async function listStorageInContext(ownerId: string, context: BrowserContext): Promise<BrowserStorageOrigin[]> {
  const metadata = readMetadata(ownerId);
  const cookies = await context.cookies();
  const origins = new Map<string, BrowserStorageOrigin>();
  for (const [origin, value] of Object.entries(metadata)) {
    origins.set(origin, {
      origin,
      storageTypes: ["persistent profile"],
      lastAccess: value.lastAccess,
      sizeBytes: 0,
      cookies: [],
      localStorage: [],
      sessionStorage: [],
    });
  }
  for (const cookie of cookies) {
    const origin = originForCookie(cookie, [...origins.keys()]);
    const existing = origins.get(origin) || {
      origin,
      storageTypes: [],
      sizeBytes: 0,
      cookies: [],
      localStorage: [],
      sessionStorage: [],
    };
    existing.cookies.push({ name: cookie.name, domain: cookie.domain, path: cookie.path, expires: cookie.expires, size: cookieSize(cookie) });
    if (!existing.storageTypes.includes("cookies")) existing.storageTypes.push("cookies");
    origins.set(origin, existing);
  }
  for (const page of context.pages()) {
    let origin: string;
    try {
      origin = new URL(page.url()).origin;
      if (origin === "null") continue;
    } catch {
      continue;
    }
    const existing = origins.get(origin) || {
      origin,
      storageTypes: [],
      sizeBytes: 0,
      cookies: [],
      localStorage: [],
      sessionStorage: [],
    };
    const pageStorage = await readPageStorage(page).catch(() => null);
    if (!pageStorage) continue;
    existing.localStorage = pageStorage.localStorage;
    existing.sessionStorage = pageStorage.sessionStorage;
    if (existing.localStorage.length && !existing.storageTypes.includes("localStorage")) existing.storageTypes.push("localStorage");
    if (existing.sessionStorage.length && !existing.storageTypes.includes("sessionStorage")) existing.storageTypes.push("sessionStorage");
    const valueBytes = [...existing.localStorage, ...existing.sessionStorage]
      .reduce((total, entry) => total + Buffer.byteLength(entry.key + entry.value, "utf8"), 0);
    existing.sizeBytes = existing.cookies.reduce((total, cookie) => total + cookie.size, 0) + Math.max(valueBytes, pageStorage.usage);
    origins.set(origin, existing);
  }
  for (const existing of origins.values()) {
    if (!existing.sizeBytes) existing.sizeBytes = existing.cookies.reduce((total, cookie) => total + cookie.size, 0);
  }
  return [...origins.values()].sort((a, b) => a.origin.localeCompare(b.origin));
}

export async function createBrowserStorageEntry(
  ownerId: string,
  rawOrigin: string,
  input: { name: string; value: string; type: "cookie" | "localStorage" | "sessionStorage" },
) {
  const origin = new URL(rawOrigin).origin;
  if (!["http:", "https:"].includes(new URL(origin).protocol)) throw new Error("Invalid browser origin");
  const name = input.name.trim();
  if (!name) throw new Error("Storage entry name is required");
  return useStorageContext(ownerId, async context => {
    await writeStorageInContext(ownerId, context, origin, { ...input, name });
  });
}

async function writeStorageInContext(ownerId: string, context: BrowserContext, origin: string,
  input: { name: string; value: string; type: "cookie" | "localStorage" | "sessionStorage" }) {
  const { name } = input;
  if (input.type === "cookie") {
    await context.addCookies([{ name, value: input.value, url: origin, path: "/" }]);
  } else {
    const existingPage = context.pages().find((page) => page.url() === origin || page.url().startsWith(`${origin}/`));
    const page = existingPage || await createManagedPage(ownerId, context);
    if (!existingPage) {
      await page.goto(await assertAllowedUrl(origin), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
    }
    await page.evaluate(({ name: key, value, type }) => {
      (type === "localStorage" ? localStorage : sessionStorage).setItem(key, value);
    }, { name, value: input.value, type: input.type });
    // Keep a newly-created origin page available so the next GET can inspect
    // local/session storage values without another navigation.
  }
  const metadata = readMetadata(ownerId);
  metadata[origin] = { lastAccess: new Date().toISOString() };
  writeMetadata(ownerId, metadata);
}

export function clearBrowserOrigin(ownerId: string, rawOrigin: string) {
  return useStorageContext(ownerId, context => clearStorageInContext(ownerId, rawOrigin, context));
}

async function clearStorageInContext(ownerId: string, rawOrigin: string, context: BrowserContext) {
  const origin = new URL(rawOrigin).origin;
  if (!["http:", "https:"].includes(new URL(origin).protocol)) throw new Error("Invalid browser origin");
  const cookies = await context.cookies();
  for (const cookie of cookies) {
    const cookieOrigin = `https://${cookie.domain.replace(/^\./, "")}`;
    if (cookieOrigin === origin || cookieOrigin === origin.replace(/^https:/, "http:")) {
      await context.clearCookies({ name: cookie.name, domain: cookie.domain, path: cookie.path });
    }
  }
  const pages = context.pages();
  let cleanupPage: Page | undefined;
  if (!pages.some((page) => page.url().startsWith(`${origin}/`) || page.url() === origin)) {
    cleanupPage = await createManagedPage(ownerId, context);
    await cleanupPage.goto(await assertAllowedUrl(origin), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
  }
  for (const page of [...pages, ...(cleanupPage ? [cleanupPage] : [])]) {
    if (page.url().startsWith(`${origin}/`) || page.url() === origin) {
      await page.evaluate(async () => {
        localStorage.clear();
        sessionStorage.clear();
        for (const registration of await navigator.serviceWorker?.getRegistrations?.() || []) await registration.unregister();
        for (const database of await indexedDB.databases?.() || []) {
          if (database.name) indexedDB.deleteDatabase(database.name);
        }
        if ("caches" in window) {
          for (const key of await caches.keys()) await caches.delete(key);
        }
      }).catch(() => undefined);
    }
  }
  await cleanupPage?.close().catch(() => undefined);
  const metadata = readMetadata(ownerId);
  delete metadata[origin];
  writeMetadata(ownerId, metadata);
}

export async function clearAllBrowserStorage(ownerId: string) {
  if (clearingProfiles.has(ownerId) || storageOperations.has(ownerId) ||
    [...actionLocks.keys()].some(key => key.startsWith(`${ownerId}:`)) ||
    [...sessions.values()].some(state => state.ownerId === ownerId && state.downloads.size)) {
    throw new Error("The browser profile is busy. Wait until current actions and downloads finish, then try again.");
  }
  clearingProfiles.add(ownerId);
  try {
    const record = persistentContexts.get(ownerId);
    const closing = closingContexts.get(ownerId);
    if (closing) await closing;
    else if (record) await retireBrowserContext(ownerId, await record, record);
    fs.rmSync(profilePath(ownerId), { recursive: true, force: true });
    fs.rmSync(metadataPath(ownerId), { force: true });
  } finally {
    clearingProfiles.delete(ownerId);
  }
}
