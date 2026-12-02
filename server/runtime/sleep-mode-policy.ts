import { getNotificationPrefs } from "@/server/account/notification-store";

export function sleepModeActive(ownerId?: string): boolean {
  return Boolean(ownerId && getNotificationPrefs(ownerId).sleepMode === true);
}

/** Read the current account policy at prompt construction, not chat creation. */
export function sleepModeRunInstruction(ownerId?: string): string {
  if (!sleepModeActive(ownerId)) return "";
  return "Sleep Mode is active. Do not ask routine questions or wait for routine choices. Use a safe assumption when appropriate and finish all independent work. If a critical decision or missing information still blocks part of the task, leave that part undone and explain it in the final report. Sleep Mode is not approval: never infer consent, loosen runtime permissions, or bypass mandatory confirmation or protected credential flows.";
}
