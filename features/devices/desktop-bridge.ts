"use client";
import { useEffect, useState } from "react";
import type { DesktopShortcuts } from "@/shared/domain/devices/desktop-assistant";
import type { DiscordPresenceReport, DiscordPresenceSettings, DiscordPresenceSnapshot } from "@/shared/domain/devices/discord-presence";

export const DESKTOP_APP_DOWNLOAD_URL = "https://github.com/f1shyondrugs/Metis-Apps/releases/latest";

export type LocalDeviceState = {
  paired?: boolean; clientId?: string; connection?: string; permissionMode?: string;
  platform?: string; version?: string; desktopAvailable?: boolean; desktopReason?: string; hideOverlayFromCapture?: boolean; autostartEnabled?: boolean;
  fileDrop?: { available: boolean; error: string };
  appUpdate?: { phase: string; available: boolean; version: string; message: string };
  assistant?: { hotkey: string; shortcuts?:DesktopShortcuts; defaults?:DesktopShortcuts; hotkeyAvailable: boolean; error?: string };
};
export type DesktopBridge = {
  openDeviceSettings: () => Promise<void>;
  deviceState?: () => Promise<LocalDeviceState>;
  deviceLogs?: () => Promise<unknown>;
  onboardingContext?: () => Promise<{installationId:string;server:string}>;
  openServerSettings?: () => Promise<void>;
  requestDesktopPermissions?: () => Promise<unknown>;
  setOverlayCaptureHidden?: (hidden:boolean) => Promise<boolean>;
  setAutostart?: (enabled:boolean) => Promise<boolean>;
  checkUpdates?: () => Promise<string>;
  onFilesDropped?: (callback:(payload:{files:Array<{name:string;bytes:Uint8Array;lastModified:number}>;point:{x:number;y:number}})=>void) => (()=>void);
  openAssistant?: () => Promise<void>;
  setShortcuts?: (value:DesktopShortcuts) => Promise<DesktopShortcuts>;
  setShortcutCapture?: (active:boolean) => Promise<void>;
  setPresence?: (value:DiscordPresenceReport) => Promise<void>;
  discordSettings?: () => Promise<DiscordPresenceSnapshot | null>;
  setDiscordSettings?: (value:Partial<DiscordPresenceSettings>) => Promise<DiscordPresenceSnapshot | null>;
  onOpenDiscordSettings?: (callback:() => void) => (()=>void);
};
export function desktopBridge(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const bridge = (window as Window & { metisApp?: DesktopBridge }).metisApp;
  return typeof bridge?.openDeviceSettings === "function" ? bridge : undefined;
}
/** True only in a desktop app new enough to offer Discord Rich Presence. */
export function useDiscordAvailable() {
  const [available, setAvailable] = useState(false);
  useEffect(() => { setAvailable(Boolean(desktopBridge()?.discordSettings)); }, []);
  return available;
}

export function useDesktopAvailable() {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => { setAvailable(Boolean(desktopBridge())); }, []);
  return available;
}
