import { notificationDatabase } from "./notification-store";
import { cleanupExpiredIncognitoChats } from "../db/db-store";
import { isSqliteBusyError } from "../db/sqlite";
export { observeNotificationEvents, createNotificationDispatcher } from "./notification-observer";
export { createObserverHealth } from "./notification-observer-health";
export { logError } from "../runtime/error-logs";

// Housekeeping belongs off the HTTP thread too. Expired chats are already hidden
// by access checks; deleting their data no longer blocks sidebar polling.
let nextCleanupAt = 0;
export function maintain() {
  if (Date.now() < nextCleanupAt) return;
  nextCleanupAt = Date.now() + 60_000;
  try { cleanupExpiredIncognitoChats(); }
  catch (error) {
    if (isSqliteBusyError(error)) nextCleanupAt = 0;
    throw error;
  }
}

// Short lock waits allow cooperative shutdown and retry on the next serial poll.
export function initialize() {
  notificationDatabase().exec("PRAGMA busy_timeout=250");
}
