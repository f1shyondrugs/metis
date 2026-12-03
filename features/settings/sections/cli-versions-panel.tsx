"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Switch } from "@/shared/ui/switch";

type CliVersion = {
  id: string;
  name: string;
  version: string | null;
  source: string;
  note?: string;
  installable?: boolean;
  supportsVersion?: boolean;
  autoUpdate?: boolean;
  phase?: "installing_runtime" | "updating_runtime" | null;
  failed?: boolean;
};

export function CliVersionsPanel({ isHostAdmin }: { isHostAdmin: boolean }) {
  const [latestVersions, setLatestVersions] = useState<Record<string, string | null>>({});
  const [targetVersions, setTargetVersions] = useState<Record<string, string>>({});
  const [installing, setInstalling] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState<string | null>(null);
  const [versions, setVersions] = useState<CliVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) { setLoading(true); setError(""); }
    try {
      const response = await fetch("/api/providers/cli-versions", { cache: "no-store" });
      const body = await response.json() as { versions?: CliVersion[]; latestVersions?: Record<string, string | null>; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not read runtime versions.");
      setVersions(body.versions || []);
      setLatestVersions(body.latestVersions || {});
    } catch (cause) {
      if (!quiet) setError(cause instanceof Error ? cause.message : "Could not read runtime versions.");
    } finally { if (!quiet) setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  const changing = Boolean(installing) || versions.some(item => item.phase);
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === "visible" && !savingPolicy) void refresh(true);
    }, changing ? 2500 : 20_000);
    return () => clearInterval(interval);
  }, [changing, refresh, savingPolicy]);

  async function installCli(item: CliVersion) {
    setInstalling(item.id);
    setError("");
    try {
      const version = item.supportsVersion ? targetVersions[item.id]?.trim() : undefined;
      const response = await fetch("/api/providers/cli-versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: item.id, ...(version ? { version } : {}) }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || `${item.name} installation failed.`);
      setTargetVersions(current => ({ ...current, [item.id]: "" }));
      await refresh(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${item.name} installation failed.`);
    } finally { setInstalling(null); }
  }

  async function changeAutoUpdate(item: CliVersion, autoUpdate: boolean) {
    setSavingPolicy(item.id);
    setError("");
    try {
      const response = await fetch("/api/providers/cli-versions", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: item.id, autoUpdate }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save auto-update preference.");
      setVersions(current => current.map(version => version.id === item.id ? { ...version, autoUpdate } : version));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save auto-update preference.");
    } finally { setSavingPolicy(null); }
  }

  return (
    <section aria-label="Agent runtime versions" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">CLI and SDK versions on this server.</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} /> Refresh
        </Button>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {loading && versions.length === 0 ? <p className="text-sm text-muted-foreground">Checking runtime versions…</p> : null}
      {!loading && !error && versions.length === 0 ? <p className="text-sm text-muted-foreground">No agent runtimes found.</p> : null}
      {versions.length > 0 ? (
        <div
          role="region"
          aria-label="Runtime versions table"
          tabIndex={isHostAdmin ? 0 : undefined}
          className="overflow-x-auto overscroll-x-contain rounded-lg border border-border/60 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <table className={isHostAdmin ? "w-full min-w-[41rem] table-fixed" : "w-full table-fixed"}>
            <colgroup>
              <col />
              <col className="w-32" />
              {isHostAdmin ? <>
                <col className="w-28" />
                <col className="w-32" />
                <col className="w-28" />
              </> : null}
            </colgroup>
            <thead className="border-b border-border/60 bg-muted/30 text-left text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5">Runtime</th>
                <th scope="col" className="px-3 py-2.5">Installed</th>
                {isHostAdmin ? <>
                  <th scope="col" className="px-3 py-2.5">Auto-update</th>
                  <th scope="col" className="px-3 py-2.5">Target version</th>
                  <th scope="col" className="px-3 py-2.5">Action</th>
                </> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {versions.map((item) => {
                const busy = installing === item.id || Boolean(item.phase);
                const phase = item.phase === "installing_runtime" ? "Installing…" : item.phase === "updating_runtime" ? "Updating…" : null;
                return (
                  <tr key={item.id}>
                    <th scope="row" className="px-4 py-3 text-left align-middle font-normal">
                      <p className="wrap-break-word text-sm font-medium">{item.name}</p>
                      <p className="wrap-break-word text-xs text-muted-foreground">{item.source}{item.note ? ` · ${item.note}` : ""}</p>
                      {phase ? <p role="status" className="text-xs text-muted-foreground">{phase}</p> : null}
                      {!phase && item.failed ? <p className="text-xs text-muted-foreground">Last update check or install failed.</p> : null}
                    </th>
                    <td className="wrap-break-word px-3 py-3 align-middle font-mono text-xs">{item.version || "Not installed"}</td>
                    {isHostAdmin ? <>
                      <td className="px-3 py-3 align-middle text-xs text-muted-foreground">
                        {item.autoUpdate !== undefined ? (
                          <Switch checked={item.autoUpdate} onCheckedChange={value => void changeAutoUpdate(item, value)}
                            aria-label={`Auto-update ${item.name}`} disabled={savingPolicy !== null} />
                        ) : "—"}
                      </td>
                      <td className="px-3 py-3 align-middle text-xs text-muted-foreground">
                        {item.installable && item.supportsVersion ? (
                          <input aria-label={`${item.name} version`}
                            className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base text-foreground sm:text-xs"
                            value={targetVersions[item.id] || ""}
                            onChange={event => setTargetVersions(current => ({ ...current, [item.id]: event.target.value }))}
                            placeholder={latestVersions[item.id] || "Version"} disabled={busy} />
                        ) : "—"}
                      </td>
                      <td className="px-3 py-3 align-middle text-xs text-muted-foreground">
                        {item.installable ? (
                          <Button type="button" size="sm" variant="outline" className="w-full px-1" onClick={() => void installCli(item)}
                            disabled={Boolean(installing) || loading || busy}>
                            {phase || (busy ? "Preparing…" : targetVersions[item.id]?.trim() || !item.version ? "Install" : "Update")}
                          </Button>
                        ) : "—"}
                      </td>
                    </> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {isHostAdmin ? <p className="text-xs text-muted-foreground">An explicit version pins a managed runtime and turns off auto-updates. External CLIs follow their vendor updater.</p> : null}
    </section>
  );
}
