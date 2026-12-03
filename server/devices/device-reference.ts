import { getRemoteClient, type RemoteClient } from "./remote-clients";
import type { ReferenceResult } from "@/shared/references/reference-search";

type DeviceReference = Pick<ReferenceResult, "id" | "label" | "detail"> & { kind: "device"; source: "explicit" };
const safeDisplay = (value: string | undefined, limit: number) => value?.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, limit);

export function deviceReference(client: RemoteClient): DeviceReference | null {
  if (client.status !== "online" && client.status !== "offline") return null;
  const os = safeDisplay(client.os, 40);
  const platform = os === "darwin" ? "macOS" : os === "win32" ? "Windows" : os === "linux" ? "Linux" : os;
  return { kind: "device", id: client.id, source: "explicit", label: safeDisplay(client.name, 240) || "Unnamed device",
    detail: [platform, client.status === "online" ? "Online" : "Offline"].filter(Boolean).join(" · ") };
}

/** A reference conveys selection, never an action permission or an Assistant origin. */
export function resolveDeviceReference(ownerId: string | undefined, id: string): DeviceReference | null {
  if (!ownerId) return null;
  const current = getRemoteClient(id, ownerId);
  return current ? deviceReference(current) : null;
}

export function resolveDevicePromptReference(ownerId: string | undefined, id: string, incognito: boolean): DeviceReference | null {
  const device = incognito ? null : resolveDeviceReference(ownerId, id);
  return device ? { ...device, detail: `${device.detail}; target client:${device.id} (subject to normal device permissions)` } : null;
}
