"use client";
import { useEffect, useRef, useState } from "react";
import { normalizeNotificationPrefs } from "@/shared/domain/account/notification-preferences";
import type { NotificationPrefs, NotificationRecord } from "@/server/account/notification-store";

/** Serial polling avoids overlap. A new account starts at the current feed tail. */
export function useAccountNotifications(owner: string | undefined, deliver: (record: NotificationRecord, prefs: NotificationPrefs) => void) {
  const callback = useRef(deliver);
  callback.current = deliver;
  const [snapshot, setSnapshot] = useState<{ owner: string; sleepMode: boolean }>();
  const [saving, setSaving] = useState<string>();
  const scope = useRef<{ owner: string; revision: number; saving: boolean } | null>(null);

  useEffect(() => {
    setSnapshot(undefined);
    setSaving(undefined);
    if (!owner) return;
    const session = { owner, revision: 0, saving: false };
    scope.current = session;
    let stopped = false;
    let cursor: number | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    const poll = async () => {
      if (session.saving) { timer = setTimeout(poll, 250); return; }
      const revision = session.revision;
      controller = new AbortController();
      try {
        const response = await fetch("/api/notifications" + (cursor === undefined ? "" : "?after=" + cursor), { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Notification feed unavailable");
        const data = await response.json() as { cursor: number; notifications: NotificationRecord[]; prefs: NotificationPrefs; hasMore: boolean };
        if (stopped) return;
        if (revision !== session.revision) { timer = setTimeout(poll, 250); return; }
        const prefs = normalizeNotificationPrefs(data.prefs);
        setSnapshot(previous => previous?.owner === owner && previous.sleepMode === prefs.sleepMode ? previous : { owner, sleepMode: prefs.sleepMode });
        for (const notification of data.notifications) {
          if (!prefs.sleepMode && cursor !== undefined && notification.sequence > cursor) callback.current(notification, prefs);
        }
        cursor = data.cursor;
        timer = setTimeout(poll, data.hasMore ? 100 : 3000);
      } catch {
        if (!stopped) timer = setTimeout(poll, 10000);
      }
    };
    void poll();
    return () => {
      stopped = true;
      if (scope.current === session) scope.current = null;
      controller?.abort();
      clearTimeout(timer);
    };
  }, [owner]);

  const sleepMode = snapshot?.owner === owner ? snapshot?.sleepMode : undefined;
  async function setSleepMode(enabled: boolean): Promise<boolean> {
    const session = scope.current;
    if (!session || session.owner !== owner || session.saving || sleepMode === undefined) return true;
    session.saving = true;
    session.revision++;
    setSaving(session.owner);
    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sleepMode: enabled }),
      });
      if (!response.ok) throw new Error("Could not save sleep mode");
      const { prefs } = await response.json() as { prefs: NotificationPrefs };
      if (prefs?.sleepMode !== enabled) throw new Error("Invalid sleep mode response");
      if (scope.current === session) setSnapshot({ owner: session.owner, sleepMode: enabled });
      return true;
    } catch {
      return scope.current !== session;
    } finally {
      session.saving = false;
      if (scope.current === session) setSaving(undefined);
    }
  }
  return { sleepMode, sleepModeSaving: Boolean(owner && saving === owner), setSleepMode };
}
