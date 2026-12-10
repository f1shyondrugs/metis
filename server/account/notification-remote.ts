import { randomUUID } from "node:crypto";
import { getRemoteClient } from "@/server/devices/remote-clients";
import { getNotificationPrefs, notificationForDisplay, type NotificationRecord } from "@/server/account/notification-store";
import { remoteNotificationAllowed } from "@/shared/domain/account/notification-preferences";
type Socket = { readyState: number; send(data: string): void; on(event: "message" | "close", callback: (raw?: unknown) => void): void };
export type ReadyNotificationSession = { clientId: string; ownerId: string; sessionId: string };
type Session = { id: string; socket: Socket; ownerId: string; native: boolean; pending: Map<string, { id: string; resolve(value: boolean): void; timer: ReturnType<typeof setTimeout> }> };
const globals = globalThis as typeof globalThis & { __metisNotificationSessions?: Map<string, Session> };
const sessions = globals.__metisNotificationSessions ??= new Map();
export function bindNotificationSession(socket: Socket, clientId: string, ownerId: string) {
  const old = sessions.get(clientId);
  if (old) {
    for (const item of old.pending.values()) { clearTimeout(item.timer); item.resolve(false); }
    old.pending.clear();
  }
  const session: Session = { id: randomUUID(), socket, ownerId, native: false, pending: new Map() };
  sessions.set(clientId, session);
  socket.on("message", raw => {
    if (sessions.get(clientId) !== session) return;
    let data;
    try { data = JSON.parse(String(raw)); } catch { return; }
    if (data?.type === "heartbeat") session.native = data.nativeNotifications === true;
    if (data?.type !== "notification_ack" || typeof data.requestId !== "string") return;
    const pending = session.pending.get(data.requestId);
    if (!pending || pending.id !== data.notificationId) return;
    session.pending.delete(data.requestId); clearTimeout(pending.timer);
    pending.resolve(data.ok === true);
  });
  socket.on("close", () => {
    if (sessions.get(clientId) === session) sessions.delete(clientId);
    for (const item of session.pending.values()) { clearTimeout(item.timer); item.resolve(false); }
    session.pending.clear();
  });
}
export function notificationCapability(clientId: string, ownerId: string) {
  const session = sessions.get(clientId);
  const client = getRemoteClient(clientId, ownerId);
  return Boolean(client && client.status !== "revoked" && session?.ownerId === ownerId && session.native && session.socket.readyState === 1);
}
export function readyNotificationSessions(): ReadyNotificationSession[] {
  // Registration and preferences are checked by the worker, then again at
  // the socket boundary because the snapshot can go stale in transit.
  return Array.from(sessions, ([clientId, session]) => ({ clientId, session }))
    .filter(({ session }) => session.native && session.socket.readyState === 1)
    .map(({ clientId, session }) => ({ clientId, ownerId: session.ownerId, sessionId: session.id }));
}

export async function sendQueuedNotification(target: ReadyNotificationSession, notification: NotificationRecord, agentFinished: boolean) {
  return sendNotification(target.clientId, target.ownerId, notification, 10000, agentFinished, target.sessionId);
}

export async function sendRemoteNotification(clientId: string, ownerId: string, notification: NotificationRecord, timeoutMs = 10000) {
  return (await sendNotification(clientId, ownerId, notification, timeoutMs, false)) === true;
}

// null means no dispatch: stale readiness must not impose a retry cooldown.
function sendNotification(clientId: string, ownerId: string, notification: NotificationRecord, timeoutMs: number, agentFinished: boolean, sessionId?: string) {
  if (!notificationCapability(clientId, ownerId) || (sessionId !== undefined && sessions.get(clientId)?.id !== sessionId)) return null;
  const age = Date.now() - Date.parse(notification.createdAt);
  if (!Number.isFinite(age) || age >= 86400000) return null;
  const prefs = getNotificationPrefs(ownerId);
  if (!remoteNotificationAllowed(prefs, agentFinished, clientId)) return null;
  const display = notificationForDisplay(ownerId, notification, prefs);
  const session = sessions.get(clientId)!;
  const requestId = randomUUID();
  return new Promise<boolean | null>(resolve => {
    const timer = setTimeout(() => { session.pending.delete(requestId); resolve(false); }, timeoutMs);
    session.pending.set(requestId, { id: notification.id, resolve, timer });
    try { session.socket.send(JSON.stringify({ type: "notification", requestId, notification: display })); }
    catch { clearTimeout(timer); session.pending.delete(requestId); resolve(null); }
  });
}
