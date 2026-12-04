"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ActivityDisclosureTrigger } from "@/shared/ui/activity-disclosure-trigger";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { LoadError } from "@/shared/ui/load-error";
import {
  advancedOptionGroups, advancedOptionKeys, advancedOptions, validAdvancedValue,
  type AdvancedOption, type AdvancedOptionKey, type AdvancedOptionValue,
  type AdvancedOverrides, type AdvancedSettingsSnapshot,
} from "@/shared/contracts/server-advanced-options";

const endpoint = "/api/admin/system/server-variables";
const sourceLabels = { override: "Advanced Options", environment: "Server environment", default: "Metis default" };
type Draft = Partial<Record<AdvancedOptionKey, string>>;
class RevisionConflict extends Error {}
function seed(overrides: AdvancedOverrides): Draft {
  return Object.fromEntries(advancedOptionKeys.flatMap(key =>
    overrides[key] === undefined ? [] : [[key, String(overrides[key])]],
  ));
}
function format(value: AdvancedOptionValue | null, definition: AdvancedOption) {
  if (value === null) return "Automatic";
  if (typeof value === "boolean") return value ? "On" : "Off";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value) +
    (definition.kind === "number" && definition.unit ? " " + definition.unit : "");
}
async function request(init?: RequestInit): Promise<AdvancedSettingsSnapshot> {
  const res = await fetch(endpoint, { cache: "no-store", ...init });
  const result = await res.json().catch(() => null);
  if (!res.ok) {
    const message = typeof result?.error === "string" ? result.error : "Could not load advanced options.";
    if (res.status === 409) throw new RevisionConflict(message);
    throw new Error(message);
  }
  if (!result?.settings || !result.overrides) throw new Error("Could not read the server's advanced options.");
  return result;
}

export function AdvancedServerOptions() {
  const [expanded, setExpanded] = useState(false);
  const [visited, setVisited] = useState(false);
  const id = useId();
  return <section className="space-y-3">
    <div className="[&>button]:min-h-11 [&>button]:text-sm [&>button]:font-medium">
      <ActivityDisclosureTrigger expanded={expanded} controls={id} onClick={() => {
        setVisited(true);
        setExpanded(value => !value);
      }}><span className="text-sm font-medium text-foreground">Advanced Options</span></ActivityDisclosureTrigger>
    </div>
    <div id={id} hidden={!expanded}>
      {visited && <AdvancedOptionsForm />}
    </div>
  </section>;
}

function AdvancedOptionsForm() {
  const prefix = useId();
  const running = useRef<AbortController | null>(null);
  const [data, setData] = useState<AdvancedSettingsSnapshot | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [loadCount, setLoadCount] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setLoadError("");
    setError("");
    setNotice("");
    setConflict(false);
    void request({ signal: controller.signal }).then(snapshot => {
      if (controller.signal.aborted) return;
      setData(snapshot);
      setDraft(seed(snapshot.overrides));
    }).catch(cause => {
      if (!controller.signal.aborted) setLoadError(cause.message || "Could not load advanced options.");
    });
    return () => { controller.abort(); running.current?.abort(); };
  }, [loadCount]);

  if (loadError) return <LoadError message={loadError} onRetry={() => setLoadCount(value => value + 1)} />;
  if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading advanced options…</p>;

  const values: AdvancedOverrides = {};
  const invalid = new Set<AdvancedOptionKey>();
  for (const key of advancedOptionKeys) {
    const raw = draft[key]?.trim();
    if (!raw) continue;
    const candidate = advancedOptions[key].kind === "boolean"
      ? raw === "true" : /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!validAdvancedValue(key, candidate)) invalid.add(key);
    else values[key] = candidate;
  }
  const dirty = advancedOptionKeys.some(key => (draft[key] || "").trim() !== String(data.overrides[key] ?? ""));
  const revision = data.revision;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || invalid.size || running.current || conflict) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await request({
        method: "PUT", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ revision, overrides: values }),
      });
      if (controller.signal.aborted) return;
      setData(updated);
      setDraft(seed(updated.overrides));
      setNotice("Advanced options saved.");
    } catch (cause) {
      if (controller.signal.aborted) return;
      setConflict(cause instanceof RevisionConflict);
      setError(cause instanceof Error ? cause.message : "Could not save advanced options.");
    } finally {
      if (running.current === controller) running.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <form className="space-y-5 pb-2" onSubmit={event => void save(event)} noValidate aria-busy={busy}>
    <p className="text-sm text-muted-foreground">
      Leave a field inherited to use the server environment or Metis defaults. Saving does not restart services.
    </p>
    {advancedOptionGroups.map(group => <fieldset key={group} className="min-w-0" disabled={busy}>
      <legend className="mb-1 text-sm font-medium">{group}</legend>
      <p className="mb-2 text-xs text-muted-foreground">{
        group === "Browser and PDF" ? "Applies to new browser and PDF requests. Existing sessions stay open." :
        group === "Worker" ? "Applies to future queue checks and job starts. Active attempts keep their budgets." :
        group === "Provider timeouts" ? "Applies the next time a provider run starts." :
        "Applies when preferences are read. Explicit account choices still take precedence."
      }</p>
      <div className="divide-y divide-border border-y border-border">
        {advancedOptionKeys.filter(key => advancedOptions[key].group === group).map(key => {
          const definition: AdvancedOption = advancedOptions[key];
          const id = prefix + "-" + key;
          const state = data.settings[key];
          const bad = invalid.has(key);
          const describedBy = id + "-active" + (definition.help ? " " + id + "-help" : "") + (bad ? " " + id + "-error" : "");
          function change(raw: string) {
            setDraft(previous => ({ ...previous, [key]: raw }));
            setNotice("");
          }
          return <div key={key} className="grid items-center gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,auto)]">
            <div className="min-w-0 space-y-0.5">
              <label htmlFor={id} className="text-sm font-medium">{definition.label}</label>
              <p id={id + "-active"} className="break-words text-xs text-muted-foreground">
                Effective: {format(state.effective, definition)} · {sourceLabels[state.source]}
              </p>
              {definition.help && <p id={id + "-help"} className="text-xs text-muted-foreground">{definition.help}</p>}
              {bad && definition.kind === "number" && <p id={id + "-error"} className="text-xs text-destructive">
                Enter {definition.minimumWhenEnabled ? "0 or " + definition.minimumWhenEnabled : definition.min}–{definition.max}.
              </p>}
            </div>
            {definition.kind === "number"
              ? <Input id={id} type="text" inputMode="numeric"
                  className="h-11 scroll-mb-24" value={draft[key] ?? ""} placeholder="Inherit"
                  aria-describedby={describedBy} aria-invalid={bad} onChange={event => change(event.target.value)} />
              : <select id={id} className="min-h-11 w-full scroll-mb-24 rounded-md border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
                  aria-describedby={describedBy} value={draft[key] ?? ""} onChange={event => change(event.target.value)}>
                  <option value="">Inherit</option><option value="true">On</option><option value="false">Off</option>
                </select>}
          </div>;
        })}
      </div>
    </fieldset>)}
    <div className="sticky bottom-0 z-10 space-y-2 border-t border-border bg-background py-3">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" className="min-h-11" disabled={busy || !dirty || !!invalid.size || conflict}>
        {busy ? "Saving…" : "Save advanced options"}
      </Button>
      {conflict
        ? <Button type="button" className="min-h-11" variant="outline" onClick={() => setLoadCount(value => value + 1)}>
          Discard edits and reload
        </Button>
        : <Button type="button" className="min-h-11" variant="ghost" disabled={busy || !dirty} onClick={() => {
          setDraft(seed(data.overrides)); setError(""); setNotice("");
        }}>Discard edits</Button>}
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      </div>
    </div>
  </form>;
}
