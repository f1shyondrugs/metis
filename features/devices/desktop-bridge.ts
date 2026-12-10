"use client";
import { useEffect, useState } from "react";
import type { DesktopShortcuts } from "@/shared/domain/devices/desktop-assistant";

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
};
export function desktopBridge(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const bridge = (window as Window & { metisApp?: DesktopBridge }).metisApp;
  return typeof bridge?.openDeviceSettings === "function" ? bridge : undefined;
}
export function useDesktopAvailable() {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => { setAvailable(Boolean(desktopBridge())); }, []);
  return available;
}
