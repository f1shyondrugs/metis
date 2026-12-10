"use client";

import { useCallback, useEffect, useState } from "react";
import { USAGE_WINDOW_AUTO } from "@/shared/domain/account/usage-display";

/**
 * Which quota window the footer shows per provider, kept on the server per
 * account (`/api/usage-display-preferences`). One shared in-memory copy feeds
 * every gauge; changes apply immediately and roll back if saving fails.
 */
type Preferences = Record<string, string>;

let shared: Preferences | null = null;
let loading: Promise<void> | null = null;
let version = 0;
const listeners = new Set<(value: Preferences) => void>();

function publish(next: Preferences) {
  shared = next;
  for (const listener of listeners) listener(next);
}

export function subscribeUsageDisplayPreferences(listener: (value: Preferences) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentUsageDisplayPreferences(): Preferences | null { return shared; }

export async function loadUsageDisplayPreferences() {
  if (loading) return loading;
  const started = version;
  loading = fetch("/api/usage-display-preferences", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) return;
      const body = (await response.json()) as { preferences?: unknown };
      // A choice made while this request was in flight is newer than the response.
      if (started !== version) return;
      if (body.preferences && typeof body.preferences === "object" && !Array.isArray(body.preferences)) {
        publish(Object.fromEntries(Object.entries(body.preferences).filter(([, value]) => typeof value === "string")) as Preferences);
      }
    })
    .catch(() => { /* a missing preference just means automatic */ })
    .finally(() => { loading = null; });
  return loading;
}

/** `null` returns the provider to automatic. Rejects (after rolling back) if the server refuses. */
export async function saveUsageDisplayPreference(providerKey: string, windowLabel: string | null) {
  const previous = shared ?? {};
  version += 1;
  const optimistic = { ...previous };
  if (windowLabel === null) delete optimistic[providerKey]; else optimistic[providerKey] = windowLabel;
  publish(optimistic);
  const mine = version;
  try {
    const response = await fetch("/api/usage-display-preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerKey, windowLabel }),
    });
    if (!response.ok) throw new Error("save failed");
    const body = (await response.json()) as { preferences?: Preferences };
    if (mine === version && body.preferences) publish(body.preferences);
  } catch {
    if (mine === version) publish(previous);
    throw new Error("The limit choice could not be saved.");
  }
}

export function useUsageDisplayPreferences() {
  const [preferences, setPreferences] = useState<Preferences>(shared ?? {});
  useEffect(() => {
    const unsubscribe = subscribeUsageDisplayPreferences(setPreferences);
    if (shared) setPreferences(shared); else void loadUsageDisplayPreferences();
    return unsubscribe;
  }, []);
  const choose = useCallback(
    (providerKey: string, windowLabel: string) => saveUsageDisplayPreference(providerKey, windowLabel === USAGE_WINDOW_AUTO ? null : windowLabel),
    [],
  );
  return { preferences, choose };
}

/** Test hook: forget the shared copy. */
export function resetUsageDisplayPreferencesForTests() {
  shared = null; loading = null; version = 0; listeners.clear();
}
