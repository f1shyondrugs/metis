"use client";
import type { AccountView } from "@/features/account/account-panel";
import { useRef, useState } from "react";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "@/features/app-shell/shell-resize-handles";
import { SIDEBAR_WIDTH_STORAGE_KEY } from "@/features/app-shell/shell-layout-contract";

export function useShellNavigationState() {
  const [notesOpen, setNotesOpen] = useState(false);
  const suppressNotesRouteRef = useRef(false);
  const [automationsOpen, setAutomationsOpen] = useState(false);
  const [automationSourceChat, setAutomationSourceChat] = useState<{ chatId: string; projectId?: string } | null>(null);
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null);
  const [focusedAutomationId, setFocusedAutomationId] = useState<string | null>(null);
  const [projectHomeId, setProjectHomeId] = useState<string | null>(null);
  const [draftProjectId, setDraftProjectId] = useState<string | null>(null);
  const [sidebarAllProjects, setSidebarAllProjects] = useState(true);
  const draftProjectIdRef = useRef<string | null>(null);
  const [sidebarProjects, setSidebarProjects] = useState<Array<{
    mode?: "chat" | "agents";
    defaultModelEnabled?: boolean;
  defaultModelId?: string;
  defaultModelParams?: Array<{ id: string; value: string }>;
    id: string;
    name: string;
    icon?: string;
    color?: string;
    logoStoredName?: string;
    updatedAt?: string;
  }>>([]);
  const [accountView, setAccountView] = useState<AccountView | null>(null);
  const [linkedSkillId, setLinkedSkillId] = useState<string>();
  const [settingsTab, setSettingsTab] = useState("general");
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<string | null>(null);
  const [settingsUpdateAvailable, setSettingsUpdateAvailable] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [desktopSidebarMounted, setDesktopSidebarMounted] = useState(true);
  const [isMacPlatform, setIsMacPlatform] = useState(false);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    if (typeof window === "undefined") return 240;
    const raw = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    const saved = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(saved)
      ? Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, saved))
      : 240;
  });
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  );
  const swipeRef = useRef<{ x: number; y: number; ignored: boolean } | null>(null);
  return {
    notesOpen, setNotesOpen, suppressNotesRouteRef, automationsOpen, setAutomationsOpen,
    automationSourceChat, setAutomationSourceChat, focusedNoteId, setFocusedNoteId, focusedAutomationId,
    setFocusedAutomationId, projectHomeId, setProjectHomeId, draftProjectId, setDraftProjectId,
    sidebarAllProjects, setSidebarAllProjects, draftProjectIdRef, sidebarProjects, setSidebarProjects,
    accountView, setAccountView, linkedSkillId, setLinkedSkillId, settingsTab, setSettingsTab,
    settingsSectionRequest, setSettingsSectionRequest, settingsUpdateAvailable,
    setSettingsUpdateAvailable, mobileNavOpen, setMobileNavOpen, desktopSidebarOpen,
    setDesktopSidebarOpen, desktopSidebarMounted, setDesktopSidebarMounted, isMacPlatform,
    setIsMacPlatform, commandPaletteOpen, setCommandPaletteOpen, sidebarWidth, setSidebarWidth,
    viewportWidth, setViewportWidth, swipeRef,
  };
}
