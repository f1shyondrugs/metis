"use client";

import { useCallback, useEffect, useState } from "react";
import { desktopBridge } from "@/features/devices/desktop-bridge";
import { reportDiscordStats } from "@/features/devices/use-discord-presence";
import type { DiscordPresenceSettings, DiscordPresenceSnapshot } from "@/shared/domain/devices/discord-presence";
import { Input } from "@/shared/ui/input";
import { OptionSwitcher } from "@/shared/ui/option-switcher";
import { Switch } from "@/shared/ui/switch";

const REFRESH_MS = 5000;

type Toggle = Exclude<keyof DiscordPresenceSettings, "applicationId" | "smallIcon">;

const GROUPS: { title: string; note?: string; rows: { key: Toggle; label: string; hint?: string }[] }[] = [
  {
    title: "In a chat",
    rows: [
      { key: "showModel", label: "Model", hint: "Otherwise the line reads “Chatting”." },
      { key: "showThinking", label: "Thinking level" },
      { key: "showFast", label: "Fast" },
    ],
  },
  {
    title: "Second line",
    note: "Changes every 20 seconds. Entries at 0 are skipped.",
    rows: [
      { key: "showAgents", label: "Running agents" },
      { key: "showTokensToday", label: "Tokens today" },
      { key: "showTokensWeek", label: "Tokens in 7 days" },
      { key: "showTokensMonth", label: "Tokens in 30 days" },
    ],
  },
  {
    title: "Card",
    rows: [
      { key: "showSectionNames", label: "Section names", hint: "Notes, calendar, automations, projects and Quick Assistant." },
      { key: "sleepMode", label: "Sleep mode", hint: "When the screen is locked or idle for 10 minutes." },
      { key: "showElapsed", label: "Elapsed time" },
      { key: "showButton", label: "“Get Metis” button" },
    ],
  },
];

const STATUS: Record<DiscordPresenceSnapshot["status"], string> = {
  off: "Off. Nothing is sent to Discord.",
  connecting: "Connecting to Discord…",
  connected: "Connected. Your Discord status is live.",
  unavailable: "Discord is not reachable. Metis retries every 30 seconds.",
  error: "Discord rejected the status.",
};

function elapsed(milliseconds: number) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  return (hours ? `${hours}:` : "") + `${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

function Preview({ snapshot, now }: { snapshot: DiscordPresenceSnapshot; now: number }) {
  const card = snapshot.preview;
  return (
    <section aria-label="Status preview" className="rounded-lg border border-border bg-muted/40 p-4">
      <p className="mb-3 text-xs text-muted-foreground">Preview</p>
      <div className="flex items-start gap-3">
        <div className="relative size-16 shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/discord/v2/${card.largeImage}.png`} alt="Metis" title={card.largeText} className="size-16 rounded-lg" />
          {card.smallImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/discord/v2/${card.smallImage}.png`} alt={card.smallText} title={card.smallText} className="absolute -bottom-1 -right-1 size-6 rounded-full border-2 border-background" />
          ) : null}
        </div>
        <div className="min-w-0 text-xs leading-5">
          <p className="text-sm font-medium">Metis</p>
          <p className="break-words">{card.details}</p>
          {card.state ? <p className="break-words">{card.state}</p> : null}
          {card.startedAt ? <p className="tabular-nums text-muted-foreground">{elapsed(now - card.startedAt)} elapsed</p> : null}
        </div>
      </div>
      {card.button ? <p className="mt-3 rounded-md bg-secondary py-1.5 text-center text-xs font-medium text-secondary-foreground">{card.button.label}</p> : null}
      <p className="mt-3 text-xs text-muted-foreground">Image hover text: {card.largeText}</p>
    </section>
  );
}

/** Discord Rich Presence settings. The values live in the desktop app on this device. */
export function DiscordSettings() {
  const [data, setData] = useState<{ snapshot: DiscordPresenceSnapshot; now: number } | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const snapshot = await desktopBridge()?.discordSettings?.();
      if (snapshot) setData({ snapshot, now: Date.now() });
      else setError("Update the Metis desktop app to use Discord status.");
    } catch {
      setError("Could not read the Discord settings from the desktop app.");
    }
  }, []);

  useEffect(() => {
    void reportDiscordStats().catch(() => {}).then(load);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  async function save(patch: Partial<DiscordPresenceSettings>) {
    try {
      const snapshot = await desktopBridge()?.setDiscordSettings?.(patch);
      if (!snapshot) return;
      setData({ snapshot, now: Date.now() });
      setError("");
      if (patch.enabled) void reportDiscordStats().then(load).catch(() => {});
    } catch {
      setError("Could not save the Discord settings on this device.");
    }
  }

  if (!data) {
    return <p role={error ? "alert" : "status"} className="text-sm text-muted-foreground">{error || "Loading…"}</p>;
  }
  const { snapshot, now } = data;
  const { settings } = snapshot;
  const applicationId = draftId ?? settings.applicationId;
  const invalidId = Boolean(applicationId.trim()) && !/^\d{17,20}$/.test(applicationId.trim());

  function commitId() {
    if (draftId === null || invalidId) return;
    void save({ applicationId: draftId.trim() }).then(() => setDraftId(null));
  }

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Preview snapshot={snapshot} now={now} />

      <div>
        <div className="flex min-h-11 items-center justify-between gap-4">
          <label htmlFor="discord-enabled" className="text-sm font-medium">Show status on Discord</label>
          <Switch id="discord-enabled" checked={settings.enabled} onCheckedChange={enabled => void save({ enabled })} />
        </div>
        <p role="status" className="text-xs text-muted-foreground">
          {snapshot.status === "error" && snapshot.problem ? snapshot.problem : STATUS[snapshot.status]}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Chat titles, prompts, project names, server addresses and device names are never sent.</p>
        {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error}</p> : null}
      </div>

      {GROUPS.map(group => (
        <fieldset key={group.title} className="min-w-0">
          <legend className="text-sm font-medium">{group.title}</legend>
          {group.note ? <p className="text-xs text-muted-foreground">{group.note}</p> : null}
          {group.rows.map(row => (
            <div key={row.key} className="flex min-h-11 items-center justify-between gap-4">
              <label htmlFor={`discord-${row.key}`} className="min-w-0 py-1 text-sm">
                <span className="block">{row.label}</span>
                {row.hint ? <span className="block text-xs text-muted-foreground">{row.hint}</span> : null}
              </label>
              <Switch id={`discord-${row.key}`} checked={settings[row.key]} onCheckedChange={value => void save({ [row.key]: value })} />
            </div>
          ))}
        </fieldset>
      ))}

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Small icon</p>
        <OptionSwitcher
          label="Small icon"
          value={settings.smallIcon}
          onChange={smallIcon => void save({ smallIcon })}
          options={[{ value: "section", label: "Section" }, { value: "provider", label: "Model provider" }, { value: "off", label: "Off" }]}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="discord-application-id" className="text-sm font-medium">Application ID</label>
        <Input
          id="discord-application-id"
          inputMode="numeric"
          autoComplete="off"
          value={applicationId}
          aria-invalid={invalidId}
          aria-describedby="discord-application-id-hint"
          onChange={event => setDraftId(event.target.value)}
          onBlur={commitId}
          onKeyDown={event => { if (event.key === "Enter") commitId(); }}
        />
        <p id="discord-application-id-hint" className={invalidId ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {invalidId ? "An Application ID has 17 to 20 digits." : "Leave empty to use the Metis application."}
        </p>
      </div>
    </div>
  );
}
