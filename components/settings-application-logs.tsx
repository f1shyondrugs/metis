"use client";

import { useEffect, useState } from "react";
import { LoadError } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import type { ErrorLogLevel, AccountLogSource, queryAccountErrorLogSummary } from "@/lib/error-logs";
import type { queryHostLogSummary } from "@/lib/settings-host-logs";

type Log = ReturnType<typeof queryAccountErrorLogSummary>[number] | Awaited<ReturnType<typeof queryHostLogSummary>>[number];
type Snapshot = { state: "loading" } | { state: "error" } | { state: "ready"; logs: Log[] };
const sourceLabel = {
  frontend: "Web client", api: "Web API", worker: "Runtime worker",
  ws: "WebSocket", telegram: "Telegram", browser: "Browser tools", system: "System", "remote-audit": "Remote device operations", "agent-runs": "Agent run outcomes",
} satisfies Record<AccountLogSource, string>;
const levelLabel = { error: "Error", warn: "Warning", info: "Info" } satisfies Record<ErrorLogLevel, string>;
const hostLabel = { "update-history": "Update history", "package-updater": "Package updater" };
const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" });
const selectClass = "h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function SettingsApplicationLogs({ isHostAdmin = false }: { isHostAdmin?: boolean }) {
  const [view, setView] = useState("account");
  const [source, setSource] = useState("");
  const [level, setLevel] = useState("");
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>({ state: "loading" });
  const host = isHostAdmin && view === "host";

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
    if (host) params.set("scope", "host");
    if (!host && source) params.set("source", source);
    if (!host && level) params.set("level", level);
    void (async () => {
      try {
        const response = await fetch("/api/error-logs/summary?" + params, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Log request failed");
        const data = await response.json() as { logs?: Log[] };
        if (!Array.isArray(data.logs)) throw new Error("Invalid log snapshot");
        if (!controller.signal.aborted) setSnapshot({ state: "ready", logs: data.logs });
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
  }, [host, level, revision, source]);

  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">
        {host
          ? "Server update history and package updater diagnostics. This view does not include account events or host service logs."
          : "Agent run outcomes, remote device operations, and reports from the web client, API, worker, and other sources attributed to your account."}
        {" "}Showing up to 50 events from the last 7 days.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {isHostAdmin && (
          <label className="flex w-full flex-col gap-1.5 text-sm font-medium sm:min-w-36 sm:flex-1 sm:w-auto">
            Scope
            <select className={selectClass} value={view} onChange={event => { setView(event.target.value); setSnapshot({ state: "loading" }); }}>
              <option value="account">My account</option>
              <option value="host">Host maintenance</option>
            </select>
          </label>
        )}
        {!host && (
          <>
            <label className="flex min-w-36 flex-1 flex-col gap-1.5 text-sm font-medium">
              Source
              <select className={selectClass} value={source} onChange={event => { setSource(event.target.value); setSnapshot({ state: "loading" }); }}>
                <option value="">All sources</option>
                {Object.entries(sourceLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label className="flex min-w-36 flex-1 flex-col gap-1.5 text-sm font-medium">
              Severity
              <select className={selectClass} value={level} onChange={event => { setLevel(event.target.value); setSnapshot({ state: "loading" }); }}>
                <option value="">All severities</option>
                {Object.entries(levelLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          </>
        )}
        <Button type="button" variant="outline" size="action" className="h-11" onClick={refresh} disabled={snapshot.state === "loading"}>
          Refresh
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">Raw messages, stacks, service output, and local desktop or remote-client logs are not shown.</p>
      {snapshot.state === "loading" ? <p role="status" className="text-sm text-muted-foreground">Loading application logs…</p>
        : snapshot.state === "error" ? <LoadError message="Could not load application logs." onRetry={refresh} />
        : snapshot.logs.length === 0
          ? <p role="status" className="text-sm text-muted-foreground">
              {host ? "No host maintenance events recorded in the last 7 days."
                : source || level ? "No account events match these filters in the last 7 days."
                : "No account events recorded in the last 7 days."}
            </p>
          : <ul aria-label={host ? "Recent host maintenance events" : "Recent account events"} className="divide-y divide-border border-y border-border">
            {snapshot.logs.map((log, index) => (
              <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
                {"level" in log
                  ? <span>{levelLabel[log.level]} <span className="text-muted-foreground">· {sourceLabel[log.source]}</span></span>
                  : <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="capitalize">{log.detail.replaceAll("-", " ")}</span>
                      <span className="text-muted-foreground"> · {hostLabel[log.source]}{"code" in log && log.code ? " · " + log.code : ""}</span>
                    </span>}
                <time className="text-muted-foreground" dateTime={new Date(log.ts).toISOString()}>{dateFormat.format(log.ts)}</time>
              </li>
            ))}
          </ul>}
    </div>
  );
}
