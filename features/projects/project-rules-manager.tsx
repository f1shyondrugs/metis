"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { ActivityDisclosureTrigger } from "@/shared/ui/activity-disclosure-trigger";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { MAX_PROJECT_RULE_LENGTH, type ProjectRule, type ProjectRuleKind, type ProjectRuleList } from "@/shared/contracts/project-rule-types";

type Draft = Pick<ProjectRule, "kind" | "content"> & Partial<Pick<ProjectRule, "id" | "version">>;
const kindLabel: Record<ProjectRuleKind, string> = { rule: "Rule", decision: "Decision" };

export function ProjectRulesManager({ projectId }: { projectId: string }) {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/rules`;
  const baseId = useId();
  const [data, setData] = useState<ProjectRuleList | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [status, setStatus] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const loadRequest = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    loadRequest.current?.abort();
    const controller = new AbortController();
    loadRequest.current = controller;
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load project rules.");
      if (!controller.signal.aborted) setData(result);
    } catch (error) {
      if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "Could not load project rules.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    void refresh();
    return () => loadRequest.current?.abort();
  }, [refresh]);

  async function save(change: Draft | Pick<ProjectRule, "id" | "version" | "archived">, success: string) {
    if (saving || loading) return;
    setSaving(true);
    setSaveError("");
    setStatus("");
    try {
      const response = await fetch(endpoint, {
        method: change.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409 || response.status === 403 || response.status === 404) void refresh();
        throw new Error(result.error || "Could not save project rule.");
      }
      const rule = result.rule as ProjectRule;
      setData(current => current && {
        ...current,
        rules: current.rules.some(entry => entry.id === rule.id)
          ? current.rules.map(entry => entry.id === rule.id ? rule : entry)
          : [...current.rules, rule],
      });
      setDraft(null);
      setStatus(result.changed ? success : change.id ? "No changes to save." : "This entry is already active.");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save project rule.");
    } finally {
      setSaving(false);
    }
  }

  function edit(next: Draft | null) {
    setSaveError("");
    setStatus("");
    setDraft(next);
  }

  const staleDraft = !!draft?.id && !data?.rules.some(rule => rule.id === draft.id && rule.version === draft.version);
  function editor(value: Draft) {
    return (
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        if (!staleDraft) void save(value, value.id ? "Entry updated." : "Entry added.");
      }}>
        <div className="grid gap-1">
          <label className="text-sm font-medium" htmlFor={`${baseId}-kind`}>Entry type</label>
          <select
            id={`${baseId}-kind`}
            className="h-9 w-fit rounded-lg border border-input bg-background px-2.5 text-base focus-visible:outline-2 focus-visible:outline-ring md:text-sm"
            value={value.kind}
            disabled={saving}
            onChange={event => setDraft({ ...value, kind: event.target.value as ProjectRuleKind })}
          >
            <option value="rule">Rule</option>
            <option value="decision">Decision</option>
          </select>
        </div>
        <div className="grid gap-1">
          <label className="text-sm font-medium" htmlFor={`${baseId}-content`}>{kindLabel[value.kind]} text</label>
          <Textarea
            id={`${baseId}-content`}
            value={value.content}
            onChange={event => setDraft({ ...value, content: event.target.value })}
            maxLength={MAX_PROJECT_RULE_LENGTH}
            rows={3}
            required
            disabled={saving}
            placeholder={value.kind === "decision" ? "What did the project owner decide?" : "What should the agent always do in this project?"}
          />
        </div>
        {staleDraft && <p role="alert" className="text-sm text-destructive">This entry changed while you were editing. Copy your draft if needed, then cancel and reopen the entry.</p>}
        {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={!data?.canEdit || saving || loading || staleDraft || !value.content.trim()}>
            {saving ? "Saving…" : "Save entry"}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => edit(null)}>Cancel</Button>
        </div>
      </form>
    );
  }

  function entry(rule: ProjectRule) {
    return (
      <li key={rule.id} className="grid min-w-0 gap-2 py-3">
        {draft?.id === rule.id ? editor(draft) : (
          <>
            <p className="text-xs font-medium text-muted-foreground">
              {kindLabel[rule.kind]}{rule.lastChangedBy === "agent" && " · Last updated by agent"}
            </p>
            <p className="whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere]">{rule.content}</p>
            {data?.canEdit && (
              <div className="flex flex-wrap gap-1">
                {!rule.archived && <Button type="button" variant="ghost" size="sm" disabled={!!draft || saving || loading}
                  onClick={() => edit({ id: rule.id, version: rule.version, kind: rule.kind, content: rule.content })}>Edit</Button>}
                <Button type="button" variant="ghost" size="sm" disabled={!!draft || saving || loading}
                  onClick={() => void save({ id: rule.id, version: rule.version, archived: !rule.archived }, rule.archived ? "Entry restored." : "Entry archived.")}>
                  {rule.archived ? "Restore" : "Archive"}
                </Button>
              </div>
            )}
          </>
        )}
      </li>
    );
  }

  const active = data?.rules.filter(rule => !rule.archived) ?? [];
  const archived = data?.rules.filter(rule => rule.archived) ?? [];

  return (
    <div className="grid gap-4" aria-busy={loading || saving}>
      {loading && !data && <p role="status" className="text-sm text-muted-foreground">Loading rules…</p>}
      {loadError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{loadError}</p>
          <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void refresh()}>Retry</Button>
        </div>
      )}
      {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
      {saveError && !draft && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
      {data && (
        <>
          {!data.canEdit && <p className="text-sm text-muted-foreground">Only the project owner can make changes.</p>}
          {data.canEdit && !draft && (
            <Button type="button" size="sm" className="w-fit" disabled={saving || loading}
              onClick={() => edit({ kind: "rule", content: "" })}><Plus aria-hidden="true" /> Add entry</Button>
          )}
          {draft && (!draft.id || !active.some(rule => rule.id === draft.id)) && editor(draft)}
          {active.length
            ? <ul aria-label="Active entries" className="divide-y divide-border border-y">{active.map(entry)}</ul>
            : <p className="text-sm text-muted-foreground">No active rules or decisions yet.</p>}
          {!!archived.length && (
            <section>
              <ActivityDisclosureTrigger expanded={showArchived} controls={`${baseId}-archived`} onClick={() => setShowArchived(current => !current)}>
                Archived ({archived.length})
              </ActivityDisclosureTrigger>
              {showArchived && <ul id={`${baseId}-archived`} aria-label="Archived entries" className="divide-y divide-border">{archived.map(entry)}</ul>}
            </section>
          )}
        </>
      )}
    </div>
  );
}
