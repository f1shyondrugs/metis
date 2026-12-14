"use client";
import { useEffect, useRef } from "react";
import { desktopBridge } from "@/features/devices/desktop-bridge";
import type { DiscordPresenceView } from "@/shared/domain/devices/discord-presence";
import { modelPresenceOptions } from "@/shared/model-picker/model-label";
import type { ModelInfo, ModelParamSelection } from "@/shared/model-picker/model-types";

const STATS_MS = 60_000;

/** Sends the current token totals and running agent count to the desktop app. */
export async function reportDiscordStats(signal?: AbortSignal) {
  const bridge = desktopBridge();
  if (!bridge?.setPresence) return;
  const todayStart = new Date().setHours(0, 0, 0, 0);
  const response = await fetch(`/api/discord-presence-stats?todayStart=${todayStart}`, { cache: "no-store", signal });
  if (response.ok) await bridge.setPresence({ stats: await response.json() });
}

/** Reports what is open to the desktop app. Does nothing in a browser or an older desktop app. */
export function useDiscordPresence({ owner, view, model, modelParams, onOpenSettings }: {
  owner: string | undefined;
  view: DiscordPresenceView;
  model: ModelInfo | undefined;
  modelParams: ModelParamSelection[];
  onOpenSettings: () => void;
}) {
  const { thinking, fast } = model ? modelPresenceOptions(model, modelParams) : { thinking: "", fast: false };
  const provider = model?.providerId || "";
  const name = model?.displayName || "";

  useEffect(() => {
    void desktopBridge()?.setPresence?.(owner
      ? { context: { view, provider, model: name, thinking, fast } }
      : { context: null, stats: null }).catch(() => {});
  }, [owner, view, provider, name, thinking, fast]);

  useEffect(() => {
    const bridge = desktopBridge();
    if (!owner || !bridge?.discordSettings) return;
    const controller = new AbortController();
    const refresh = async () => {
      const snapshot = await bridge.discordSettings?.();
      if (snapshot?.settings.enabled) await reportDiscordStats(controller.signal);
    };
    const run = () => void refresh().catch(() => {});
    run();
    const timer = window.setInterval(run, STATS_MS);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [owner]);

  const openSettings = useRef(onOpenSettings);
  useEffect(() => { openSettings.current = onOpenSettings; });
  useEffect(() => {
    if (!owner) return;
    return desktopBridge()?.onOpenDiscordSettings?.(() => openSettings.current());
  }, [owner]);
}
