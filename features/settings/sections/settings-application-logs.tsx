"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { LoadError } from "@/shared/ui/load-error";
import { Button } from "@/shared/ui/button";
import type { ErrorLogLevel, AccountLogSource, queryAccountErrorLogSummary } from "@/server/runtime/error-logs";
import type { queryHostLogSummary } from "@/server/settings/settings-host-logs";

import type { ServiceLog } from "@/server/settings/settings-service-journal";
import { desktopBridge } from "@/features/devices/desktop-bridge";

const desktopEvents = {
  connecting: ["Connecting", "info"], online: ["Connected", "info"],
  offline: ["Disconnected", "warn"], error: ["Connection error", "error"],
} as const;
type DesktopEvent = keyof typeof desktopEvents;
type DesktopLog = { ts: number; source: "local-desktop"; event: DesktopEvent };

type Log = ReturnType<typeof queryAccountErrorLogSummary>[number] | Awaited<ReturnType<typeof queryHostLogSummary>>[number] | ServiceLog | DesktopLog;
type Snapshot = { state: "loading" } | { state: "error" } | { state: "ready"; logs: Log[]; journalUnavailable?: boolean };
const sourceLabel = {
  frontend: "Web client", api: "Web API", worker: "Runtime worker",
  ws: "WebSocket", telegram: "Telegram", browser: "Browser tools", system: "System", "remote-audit": "Remote device operations", "agent-runs": "Agent run outcomes", "automation-runs": "Automation run outcomes",
} satisfies Record<AccountLogSource, string>;
const levelLabel = { error: "Error", warn: "Warning", info: "Info" } satisfies Record<ErrorLogLevel, string>;
const hostLabel = { "update-history": "Update history", "package-updater": "Package updater" };
const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" });
function LogFilter({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: ReadonlyArray<readonly [string, string]>;
  onChange: (value: string) => void;
}) {
  const name = options.find(([key]) => key === value)?.[1];
  return (
    <div className="flex min-w-36 flex-1 flex-col gap-1.5 text-sm font-medium">
      <span>{label}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" aria-label={label + ": " + name} className="h-11 w-full justify-between px-3 font-normal">
            <span className="truncate">{name}</span>
            <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
            {options.map(([key, title]) => (
              <DropdownMenuRadioItem key={key} value={key} className="min-h-9 pointer-coarse:min-h-11">{title}</DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function LogTime({ ts }: { ts: number }) {
  return <time className="text-xs tabular-nums text-muted-foreground" dateTime={new Date(ts).toISOString()}>{dateFormat.format(ts)}</time>;
}

function AccountLogRow({ log }: { log: ReturnType<typeof queryAccountErrorLogSummary>[number] }) {
  return (
    <li>
      <Collapsible>
        <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Badge variant={log.level === "error" ? "destructive" : log.level === "warn" ? "outline" : "secondary"}>{levelLabel[log.level]}</Badge>
              {log.detail?.operation
                ? <><span>{log.detail.operation}</span><span className="text-muted-foreground">{sourceLabel[log.source]}</span></>
                : <span>{sourceLabel[log.source]}</span>}
            </span>
            <LogTime ts={log.ts} />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent className="mx-2 mb-2 border-l border-border py-1 pl-4 text-sm">
          <p className="text-foreground">{log.detail?.message ?? "No additional details are available for this event."}</p>
          {log.detail?.code && <p className="mt-1 text-xs text-muted-foreground">Code: <code>{log.detail.code}</code></p>}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

export function SettingsApplicationLogs({ isHostAdmin = false }: { isHostAdmin?: boolean }) {
  const [view, setView] = useState("account");
  const [source, setSource] = useState("");
  const [level, setLevel] = useState("");
  const [range, setRange] = useState("168");
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>({ state: "loading" });
  const [desktopAvailable, setDesktopAvailable] = useState(false);
  useEffect(() => { setDesktopAvailable(typeof desktopBridge()?.deviceLogs === "function"); }, []);
  const desktop = desktopAvailable && view === "desktop";
  const services = isHostAdmin && view === "services";
  const host = isHostAdmin && view === "host";
  const account = !host && !services && !desktop;
  const scopes = [
    ["account", "My account"],
    ...(isHostAdmin ? [["host", "Host maintenance"], ["services", "Host services"]] : []),
    ...(desktopAvailable ? [["desktop", "This desktop"]] : []),
  ] as Array<[string, string]>;

  function refresh() {
    setSnapshot({ state: "loading" });
    setRevision(value => value + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setSnapshot({ state: "error" });
    }, 10_000);
    const params = new URLSearchParams();
    if (!account) params.set("scope", services ? "services" : "host");
    const now = Date.now();
    const since = now - Number(range) * 3_600_000;
    params.set("since", String(since));
    if (account) params.set("details", "1");
    if (account && source) params.set("source", source);
    if (account && level) params.set("level", level);
    void (async () => {
      try {
        if (desktop) {
          const native = await desktopBridge()?.deviceLogs?.();
          if (!Array.isArray(native)) throw new Error("Desktop history unavailable");
          const logs: DesktopLog[] = native.slice(0, 50).flatMap(row => {
            if (!row || !Number.isSafeInteger(row.ts) || row.ts < since || row.ts > Date.now() ||
                typeof row.event !== "string" || !Object.hasOwn(desktopEvents, row.event)) return [];
            return [{ ts: Number(row.ts), source: "local-desktop", event: row.event as DesktopEvent }];
          });
          if (!controller.signal.aborted) setSnapshot({ state: "ready", logs });
          return;
        }
        const response = await fetch("/api/error-logs/summary?" + params, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Log request failed");
        const data = await response.json() as { logs?: Log[]; journalStatus?: "available" | "unavailable" };
        if (!Array.isArray(data.logs)) throw new Error("Invalid log snapshot");
        if (!controller.signal.aborted) setSnapshot({ state: "ready", logs: data.logs, journalUnavailable: services && data.journalStatus !== "available" });
      } catch {
        if (!controller.signal.aborted) setSnapshot({ state: "error" });
      } finally {
        window.clearTimeout(timeout);
      }
    })();
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [account, desktop, services, level, range, revision, source]);

  function changeFilter(current: string, value: string, setValue: (value: string) => void) {
    if (value === current) return;
    setSnapshot({ state: "loading" });
    setValue(value);
  }

  const rangeLabel = range === "1" ? "last hour" : range === "24" ? "last 24 hours" : "last 7 days";
  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">
        {desktop ? "Recent connection events for this desktop and the current paired Metis server. History resets when the app restarts or the pairing changes."
          : services ? "Recent system journal events for the Metis web, worker and gateway services."
          : host
          ? "Server update history and package updater diagnostics."
          : "Agent and automation run outcomes, remote device operations, and reports from the web client, API, worker, and other sources attributed to your account."}
        {" "}Showing up to 50 events from the {rangeLabel}.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {scopes.length > 1 && (
          <LogFilter label="Scope" value={view} options={scopes}
            onChange={value => changeFilter(view, value, setView)} />
        )}
        {account && (
          <>
            <LogFilter label="Source" value={source} options={[["", "All sources"], ...Object.entries(sourceLabel)]}
              onChange={value => changeFilter(source, value, setSource)} />
            <LogFilter label="Severity" value={level} options={[["", "All severities"], ...Object.entries(levelLabel)]}
              onChange={value => changeFilter(level, value, setLevel)} />
          </>
        )}
        <LogFilter label="Time range" value={range} options={[["1", "Last hour"], ["24", "Last 24 hours"], ["168", "Last 7 days"]]}
          onChange={value => changeFilter(range, value, setRange)} />
        <Button type="button" variant="outline" size="action" className="h-11" onClick={refresh} disabled={snapshot.state === "loading"}>
          Refresh
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {desktop ? "Only connection status is shown. Nothing is uploaded."
          : !account ? "Raw service output and device log files are not shown."
          : "Open an event to see its details. Raw messages and stack traces are not shown."}
      </p>
      {snapshot.state === "loading" ? <p role="status" className="text-sm text-muted-foreground">Loading application logs…</p>
        : snapshot.state === "error" ? <LoadError message="Could not load application logs." onRetry={refresh} />
        : snapshot.journalUnavailable ? <p role="status" className="text-sm text-muted-foreground">The system journal is not available to this installation.</p>
        : snapshot.logs.length === 0
          ? <p role="status" className="text-sm text-muted-foreground">
              {desktop ? "No desktop connection events recorded in the " + rangeLabel + "."
                : services ? "No Metis service events recorded in the " + rangeLabel + "."
                : host ? "No host maintenance events recorded in the " + rangeLabel + "."
                : source || level ? "No account events match these filters in the " + rangeLabel + "."
                : "No account events recorded in the " + rangeLabel + "."}
            </p>
          : <ul aria-label={desktop ? "Recent desktop connection events" : services ? "Recent Metis service events" : host ? "Recent host maintenance events" : "Recent account events"} className="divide-y divide-border border-y border-border">
            {snapshot.logs.map((log, index) => "level" in log ? <AccountLogRow key={index} log={log} /> : log.source === "local-desktop" ? (
              <li key={index} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>{desktopEvents[log.event][0]} · {levelLabel[desktopEvents[log.event][1]]}</span>
                <LogTime ts={log.ts} />
              </li>
            ) : (
              <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="capitalize">{log.source === "service-journal" ? levelLabel[log.detail] : log.detail.replaceAll("-", " ")}</span>
                  <span className="text-muted-foreground"> · {log.source === "service-journal" ? ({ web: "Metis web", worker: "Metis worker", gateway: "Metis gateway" })[log.service] : hostLabel[log.source]}{"code" in log && log.code ? " · " + log.code : ""}</span>
                </span>
                <LogTime ts={log.ts} />
              </li>
            ))}
          </ul>}
    </div>
  );
}
