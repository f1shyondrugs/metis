"use client";
import { ChatTranscriptImport } from "@/features/chat/session/chat-transcript-import";
import { CustomSelect, SettingsTile } from "@/features/settings/navigation/settings-navigation-controls";
import { LoadError } from "@/shared/ui/load-error";
import { SettingsApplicationLogs } from "@/features/settings/sections/settings-application-logs";
import { PublicShareUrlHint, usePublicBaseUrl } from "@/shared/sharing/public-base-url-view";
import { chatShareUrl } from "@/shared/sharing/public-base-url";
import { DesktopDeviceSettings, RemoteClientInstallActions } from "@/features/devices/desktop-device-settings";
import { RecentlyDeletedChats } from "@/features/chat/session/recently-deleted-chats";
import { AdminToolPolicyPanel } from "@/features/settings/sections/admin-tool-policy-panel";
import { NamedVaultEntriesPanel } from "@/features/settings/sections/named-vault-entries";
import { PasskeySettings } from "@/features/settings/sections/passkey-settings";

import { Fragment, useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Archive, ArchiveRestore, ArrowLeft, Bell, Brain, BookOpen, Check, ChevronDown, FileUp, Gauge, Paperclip, Download, Globe2, KeyRound, Link2, ListFilter, Mic, Monitor, MoreHorizontal, Palette, Puzzle, Plus, RefreshCw, RotateCcw, Server, Settings2, ShieldCheck, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Apple as AppleLogo, Microsoft as MicrosoftLogo } from "@lobehub/icons";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { ModelChainsPanel } from "@/features/settings/sections/model-chains-panel";
import { ModelPicker } from "@/shared/model-picker/model-picker";
import { ModelOptionsMenu } from "@/shared/model-picker/model-options-menu";
import { Textarea } from "@/shared/ui/textarea";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/shared/ui/tabs";
import { cn } from "@/shared/ui/utils";
import { modelForSelection } from "@/shared/model-picker/model-selection";
import type { MemoryItem } from "@/features/agents/memories-panel";
import { MicrophoneSettings } from "@/features/settings/sections/microphone-settings";
import { VoiceDictionarySettings } from "@/features/settings/sections/voice-dictionary-settings";
import { ProviderLimitSettings } from "@/features/settings/sections/provider-limit-settings";
import { ProviderRetrySettings } from "@/features/settings/sections/provider-retry-settings";
import { AppearanceSettings } from "@/features/settings/sections/appearance-settings";
import { useAppearance } from "@/shared/ui/appearance-provider";
import { NotificationDeliverySettings } from "@/features/account/notification-delivery-settings";
import { RemoteNotificationSettings, RemoteDeviceNotificationSwitch } from "@/features/devices/remote-notification-settings";
import { useNotificationSettings } from "@/features/account/use-notification-settings";
import { AgentRuntimeSettings } from "@/features/settings/sections/agent-runtime-settings";
import { AttachmentSettings } from "@/features/settings/sections/attachment-settings";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { AdminUsersPanel } from "@/features/settings/sections/admin-users-panel";
import { PlanUsagePanel } from "@/features/chat/composer/quota-gauges";
import { UpdateSettingsPanel, UpdateStatusProbe } from "@/features/settings/sections/update-channel-nav";
import { CliVersionsPanel } from "@/features/settings/sections/cli-versions-panel";
import { BrowserSettingsControls } from "@/features/settings/sections/browser-settings-controls";
import type { UsageSnapshot } from "@/features/account/usage-display";
import {SettingsSearch} from "@/features/settings/navigation/settings-search";
import { visibleSettingsTabs, settingsOverviewSections, type SettingsSearchEntry } from "@/features/settings/navigation/settings-navigation";
import type { ModelInfo, ModelParamSelection } from "@/shared/model-picker/model-types";
import type { FinishSound } from "@/features/settings/sections/finish-sound-types";
import type { SettingsPaneId } from "@/features/settings/navigation/settings-pane";
import { SETTINGS_SECTION_TO_PANE, scrollSettingsSection, settingsCategoryLabel, SETTINGS_CATEGORY_DESCRIPTIONS, settingsCategoryIcon, SettingsExternalLinks, SettingsFeaturePane, SettingsOverview } from "@/features/settings/navigation/settings-pane";
import type { RemoteClient } from "@/features/settings/sections/remote-permissions-editor";
import type { ProviderConnection } from "@/features/settings/sections/provider-connection-types";
import { providerConnectionDraft } from "@/features/settings/sections/provider-connection-types";
import { RemotePermissionsEditor } from "@/features/settings/sections/remote-permissions-editor";
import { useProviderConnections } from "@/features/settings/sections/use-provider-connections";
import { useDeviceManagement } from "@/features/settings/sections/use-device-management";
import { ProviderConnectionsPane } from "@/features/settings/sections/provider-connections-pane";

type ArchivedChat = {
  id: string;
  title: string;
  updatedAt: string;
  pinned?: boolean;
  archived?: boolean;
  share?: {
    id: string;
    active: boolean;
    passwordProtected: boolean;
  };
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mobile?: boolean;
  settingsTab: string;
  onSettingsTabChange: (tab: string) => void;
  sectionRequest?: string | null;
  onSectionRequestHandled?: () => void;
  memories: MemoryItem[];
  soundCuesEnabled: boolean;
  onSoundCuesEnabledChange: (enabled: boolean) => void;
  voiceInputEnabled: boolean;
  voiceMaxDurationSeconds: number;
  voiceProvider: "openai" | "local" | "custom" | "browser";
  voiceModelId: string;
  voiceRealtime: boolean;
  voiceEndpoint: string;
  onVoiceApiKeySave: (apiKey: string) => Promise<void>;
  onVoiceInputSettingsChange: (settings: {
    enabled?: boolean;
    maxDurationSeconds?: number;
    provider?: "openai" | "local" | "custom" | "browser";
    modelId?: string;
    realtime?: boolean;
    endpoint?: string;
  }) => void;
  browserEnabled: boolean;
  browserRealtime: boolean;
  browserFps: number;
  browserViewportWidth: number;
  browserViewportHeight: number;
  onBrowserSettingsChange: (settings: {
    browserEnabled?: boolean;
    browserRealtime?: boolean;
    browserFps?: number;
    browserViewportWidth?: number;
    browserViewportHeight?: number;
  }) => void;
  compressionEnabled: boolean;
  compressionMode: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
  compressionToolResults: boolean;
  compressionChatHistory: boolean;
  onCompressionSettingsChange: (settings: {
    enabled?: boolean;
    mode?: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
    compressToolResults?: boolean;
    compressChatHistory?: boolean;
  }) => void;
  models: ModelInfo[];
  favoriteModelKeys: string[];
  onToggleFavoriteModel: (modelId: string) => void;
  subagentModelEnabled: boolean;
  onSubagentModelEnabledChange: (enabled: boolean) => void;
  subagentModelId: string;
  onSubagentModelIdChange: (modelId: string) => void;
  subagentModelParams: ModelParamSelection[];
  onSubagentModelParamsChange: (params: ModelParamSelection[]) => void;
  finishSound: FinishSound | null;
  onFinishSoundChange: (sound: FinishSound | null) => void;
  onTestFinishSound: () => void;
  onMemoriesChanged: () => void;
  onMemoryDeleted: (id: string) => void;
  onChatsChanged: () => void;
  onTranscriptImported?: (chatId: string) => void;
  usageSnapshot: UsageSnapshot | null;
  onRefreshUsage: () => Promise<void>;
  onModelsChanged?: () => void;
  onModesChanged?: () => void;
  onResetMetis?: () => Promise<void>;
  isHostAdmin?: boolean;
};

export function SettingsPanel({
  open,
  onOpenChange,
  mobile = false,
  settingsTab,
  onSettingsTabChange,
  sectionRequest,
  onSectionRequestHandled,
  memories,
  soundCuesEnabled,
  onSoundCuesEnabledChange,
  voiceInputEnabled,
  voiceMaxDurationSeconds,
  voiceProvider,
  voiceModelId,
  voiceRealtime,
  voiceEndpoint,
  onVoiceApiKeySave,
  onVoiceInputSettingsChange,
  browserEnabled,
  browserRealtime,
  browserFps,
  browserViewportWidth,
  browserViewportHeight,
  onBrowserSettingsChange,
  compressionEnabled,
  compressionMode,
  compressionToolResults,
  compressionChatHistory,
  onCompressionSettingsChange,
  models,
  favoriteModelKeys,
  onToggleFavoriteModel,
  subagentModelEnabled,
  onSubagentModelEnabledChange,
  subagentModelId,
  onSubagentModelIdChange,
  subagentModelParams,
  onSubagentModelParamsChange,
  finishSound,
  onFinishSoundChange,
  onTestFinishSound,
  onMemoriesChanged,
  onMemoryDeleted,
  onChatsChanged,
  onTranscriptImported,
  usageSnapshot,
  onRefreshUsage,
  onModelsChanged,
  onResetMetis,
  isHostAdmin = false,
}: Props) {
  const appearance = useAppearance();
  const publicBaseUrl = usePublicBaseUrl();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [deletingMemoryIds, setDeletingMemoryIds] = useState<Set<string>>(
    () => new Set(),
  );
  type BrowserStorageItem = {
    origin: string;
    storageTypes: string[];
    lastAccess?: string;
    sizeBytes: number;
    cookies: Array<{ name: string; domain: string; path: string; expires: number; size: number }>;
    localStorage: Array<{ key: string; value: string }>;
    sessionStorage: Array<{ key: string; value: string }>;
  };
  const [browserStorage, setBrowserStorage] = useState<BrowserStorageItem[]>([]);
  const [browserStorageLoading, setBrowserStorageLoading] = useState(false);
  const [expandedBrowserOrigin, setExpandedBrowserOrigin] = useState<string | null>(null);
  const [browserStorageDraft, setBrowserStorageDraft] = useState({ type: "cookie" as "cookie" | "localStorage" | "sessionStorage", name: "", value: "" });
  const [browserStorageSaving, setBrowserStorageSaving] = useState(false);
  const [browserStorageError, setBrowserStorageError] = useState("");
  const [browserStorageDeleteTarget, setBrowserStorageDeleteTarget] = useState<string | null>(null);
  const [browserStorageClearAll, setBrowserStorageClearAll] = useState(false);
  const [settingsPane, setSettingsPane] = useState<SettingsPaneId>(() => sectionRequest ? SETTINGS_SECTION_TO_PANE[sectionRequest] ?? "tab" : "tab");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(!sectionRequest);
  const [settingsSearchTarget, setSettingsSearchTarget] = useState<string | null>(null);
  const settingsContentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !sectionRequest) return;
    const pane = SETTINGS_SECTION_TO_PANE[sectionRequest];
    if (pane) { setMobileMenuOpen(false); setSettingsPane(pane); setSettingsSearchTarget("pane"); }
    onSectionRequestHandled?.();
  }, [open, sectionRequest, onSectionRequestHandled]);

  function openSettingsSearchResult(entry: SettingsSearchEntry) {
    if (mobile && entry.sectionId === "settings-links") {
      setSettingsPane("tab");
      setMobileMenuOpen(true);
      setSettingsSearchTarget("settings-links");
      return;
    }
    setMobileMenuOpen(false);
    const pane = entry.sectionId ? SETTINGS_SECTION_TO_PANE[entry.sectionId] : undefined;
    onSettingsTabChange(entry.tab);
    setSettingsPane(pane ?? "tab");
    setBrowserStorageQuery("");
    setSettingsSearchTarget(pane ? "pane" : entry.sectionId ?? "top");
  }

  function openSettingsCategory(tab: string) {
    setMobileMenuOpen(false);
    setSettingsPane("tab");
    setBrowserStorageQuery("");
    setSettingsSearchTarget("top");
    onSettingsTabChange(tab);
  }

  function backToSettingsMenu() {
    setSettingsPane("tab");
    setMobileMenuOpen(true);
    setSettingsSearchTarget(`settings-category-${settingsTab}`);
  }

  function openSettingsPane(pane: SettingsPaneId, tab = settingsTab) {
    setMobileMenuOpen(false);
    onSettingsTabChange(tab);
    setSettingsPane(pane);
    setSettingsSearchTarget("pane");
  }

  function backToSettings(sectionId: string) {
    setMobileMenuOpen(false);
    setSettingsPane("tab");
    setSettingsSearchTarget(sectionId);
  }

  useEffect(() => {
    if (!open || !settingsSearchTarget) return;
    const frame = window.requestAnimationFrame(() => {
      if (settingsSearchTarget === "top" || settingsSearchTarget === "pane") {
        settingsContentRef.current?.scrollTo({top: 0, behavior: "instant"});
        const heading = settingsContentRef.current?.querySelector<HTMLElement>("[data-settings-heading], h2, h3");
        if (heading) { heading.tabIndex = -1; heading.focus({preventScroll: true}); }
      } else scrollSettingsSection(settingsSearchTarget);
      setSettingsSearchTarget(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, settingsTab, settingsPane, settingsSearchTarget, mobileMenuOpen]);

  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [browserStorageQuery, setBrowserStorageQuery] = useState("");
  const [compressionPreview, setCompressionPreview] = useState("");
  const [compressionPreviewResult, setCompressionPreviewResult] = useState<{
    text: string;
    inputChars: number;
    outputChars: number;
    savingsPercent: number;
  } | null>(null);
  const [compressionPreviewBusy, setCompressionPreviewBusy] = useState(false);
  const notificationSettings = useNotificationSettings(open);
  const {
    loadRemoteClients,
    loadGlobalRemoteAllowlist,
    remoteClients,
    desktopStatusChecked,
    desktopStatusBusyId,
    checkDesktopPermissions,
    remotePairStep,
    setRemoteClients,
    remotePairExistingIds,
    setRemotePairStep,
    remoteBusy,
    remoteGlobalAllowlistBusy,
    remoteGlobalAllowlistLoaded,
    saveGlobalRemoteAllowlist,
    remoteGlobalAllowlistDraft,
    setRemoteGlobalAllowlistDraft,
    remoteGlobalAllowlistError,
    renameRemoteClient,
    desktopStatusById,
    updateRemotePolicy,
    testRemoteConnection,
    setRemoteClientDeleteTarget,
    remotePermissionMode,
    setRemotePermissionMode,
    createRemoteEnrollment,
    remoteInstallerUrls,
    remotePlatform,
    remoteServerUrl,
    remotePairToken,
    remoteCommands,
    remoteCommand,
    copyRemoteCommand,
    remoteClientDeleteTarget,
    revokeRemoteClient,
  } = useDeviceManagement();

  const [voiceApiKey, setVoiceApiKey] = useState("");
  const [voiceKeyBusy, setVoiceKeyBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<
    { type: "provider"; item: ProviderConnection } | null
  >(null);
  const provider = useProviderConnections({ onSettingsTabChange, setSettingsPane, onModelsChanged, onRefreshUsage });
  const {
    loadProviders,
    providersLoaded,
    providerAdding,
    providerDraft,
    providerConnections,
    providerDefinitions,
    setProviderDraft,
    sortedProviderConnections,
    providersError,
    providerBusy,
    editProviderConnection,
    resetProviderDraft,
    toggleProviderConnection,
    selectedProviderConnection,
    selectedProviderDefinition,
    testProviderConnection,
    selectProvider,
    selectableProviders,
    saveProviderConnection,
    connectProviderOAuth,
    setProviderAdding,
    oauthFlow,
    oauthCode,
    setOauthCode,
    submitOAuthCode,
    discoverProviderModels,
    deleteProviderConnection,
  } = provider;

  const [archivedChats, setArchivedChats] = useState<ArchivedChat[]>([]);
  const [sharedChats, setSharedChats] = useState<ArchivedChat[]>([]);
  const [archivedChatsLoaded, setArchivedChatsLoaded] = useState(false);
  const [archivedChatsError, setArchivedChatsError] = useState("");
  const [resetMetisOpen, setResetMetisOpen] = useState(false);

  const loadBrowserStorage = useCallback(async () => {
    setBrowserStorageLoading(true);
    setBrowserStorageError("");
    try {
      const response = await fetch("/api/browser/storage", { cache: "no-store" });
      const data = (await response.json()) as { origins?: typeof browserStorage; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load browser storage");
      setBrowserStorage(data.origins || []);
    } catch (error) {
      setBrowserStorageError(error instanceof Error ? error.message : "Could not load browser storage");
    } finally {
      setBrowserStorageLoading(false);
    }
  }, []);

  const createBrowserStorage = useCallback(async (origin: string) => {
    if (!browserStorageDraft.name.trim()) return;
    setBrowserStorageSaving(true);
    try {
      const response = await fetch("/api/browser/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origin, ...browserStorageDraft, name: browserStorageDraft.name.trim() }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create browser storage entry");
      setBrowserStorageDraft((current) => ({ ...current, name: "", value: "" }));
      toast.success("Storage entry created");
      await loadBrowserStorage();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create browser storage entry");
    } finally {
      setBrowserStorageSaving(false);
    }
  }, [browserStorageDraft, loadBrowserStorage]);

  const clearBrowserStorage = useCallback(async (origin?: string) => {
    const response = await fetch("/api/browser/storage", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(origin ? { origin } : { all: true }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not clear browser storage");
    toast.success(origin ? `Browser data cleared for ${origin}` : "All browser data cleared");
    await loadBrowserStorage();
  }, [loadBrowserStorage]);

  useEffect(() => {
   if (!open) {
    setSettingsPane("tab");
    setBrowserStorageQuery("");
    return;
   }
   if (settingsTab === "general" || settingsPane === "browser-storage") {
    void loadBrowserStorage();
   }
  }, [loadBrowserStorage, open, settingsPane, settingsTab]);

  useEffect(() => {
    if (!open || settingsTab !== "devices") return;
    void loadRemoteClients();
    void loadGlobalRemoteAllowlist();
    const timer = window.setInterval(() => void loadRemoteClients(), 2_000);
    return () => window.clearInterval(timer);
  }, [loadRemoteClients, loadGlobalRemoteAllowlist, open, settingsTab]);
  useEffect(() => {
    if (!open || settingsTab !== "devices") return;
    for (const client of remoteClients) {
      if (client.status !== "online" || !client.capabilities?.includes("desktop_gui")) continue;
      if (desktopStatusChecked.current.has(client.id) || desktopStatusBusyId === client.id) continue;
      void checkDesktopPermissions(client);
    }
  }, [checkDesktopPermissions, desktopStatusBusyId, open, remoteClients, settingsTab]);
  useEffect(() => {
    if (remotePairStep !== "install") return;
    let active = true;
    const checkForConnection = async () => {
      try {
        const response = await fetch("/api/remote-clients", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { clients?: RemoteClient[] };
        if (!active) return;
        const clients = data.clients || [];
        setRemoteClients(clients);
        const knownIds = new Set(remotePairExistingIds);
        const connectedClient = clients.find((client) => !knownIds.has(client.id) && client.status === "online");
        if (connectedClient) {
          setRemotePairStep("finish");
          toast.success(`${connectedClient.name} connected`);
        }
      } catch {
        // The normal settings refresh will retry while the modal is open.
      }
    };
    void checkForConnection();
    const timer = window.setInterval(() => void checkForConnection(), 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [remotePairExistingIds, remotePairStep]);

  const loadArchivedChats = useCallback(async () => {
    setArchivedChatsLoaded(false);
    setArchivedChatsError("");
    try {
      const chats: ArchivedChat[] = [];
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams({ includeArchived: "true", limit: "100" });
        if (cursor) params.set("cursor", cursor);
        const res = await fetch("/api/chats?" + params, { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load archived chats");
        const data = (await res.json()) as { chats?: ArchivedChat[]; nextCursor: string | null };
        chats.push(...(data.chats || []));
        cursor = data.nextCursor;
      } while (cursor);
      setArchivedChats(chats.filter((chat) => chat.archived));
      setSharedChats(chats.filter((chat) => chat.share?.active));
    } catch (error) {
      setArchivedChatsError(error instanceof Error ? error.message : "Failed to load chats");
    } finally {
      setArchivedChatsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadArchivedChats();
      void loadProviders();
    }
  }, [loadArchivedChats, loadProviders, open]);

  async function updateArchivedChat(id: string, archived: boolean) {
    const res = await fetch(`/api/chats/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived }),
    });
    if (!res.ok) {
      toast.error("Failed to update chat");
      return;
    }
    await loadArchivedChats();
    onChatsChanged();
    toast.success(archived ? "Chat archived" : "Chat restored");
  }

  async function deleteArchivedChat(id: string) {
    const res = await fetch(`/api/chats/${id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to delete chat");
      return;
    }
    await loadArchivedChats();
    onChatsChanged();
    toast.success("Chat deleted");
  }

  async function deactivateShare(chat: ArchivedChat) {
    const res = await fetch(`/api/chats/${chat.id}/share`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to deactivate share");
      return;
    }
    await loadArchivedChats();
    onChatsChanged();
    toast.success("Share link deactivated");
  }

  async function addMemory() {
    const content = draft.trim();
    if (!content || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(
          (err as { error?: string }).error || "Could not add memory",
        );
      }
      setDraft("");
      onMemoriesChanged();
      toast.success("Memory saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not add memory");
    } finally {
      setBusy(false);
    }
  }

  async function removeMemory(id: string) {
    if (deletingMemoryIds.has(id)) return;
    setDeletingMemoryIds((current) => new Set(current).add(id));
    try {
      const res = await fetch(`/api/memories/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete");
      onMemoryDeleted(id);
      toast.success("Memory deleted");
    } catch {
      toast.error("Could not delete memory");
    } finally {
      setDeletingMemoryIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }



  function handleFinishSoundUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("audio/")) {
      toast.error("Please choose an audio file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Custom sounds must be 5 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      onFinishSoundChange({ name: file.name, dataUrl: reader.result });
      toast.success("Custom finish sound saved");
    };
    reader.onerror = () => toast.error("Could not read the audio file.");
    reader.readAsDataURL(file);
  }

  const filteredBrowserStorage = browserStorage.filter((item) => {
   const query = String(browserStorageQuery ?? "").trim().toLowerCase();
   if (!query) return true;
   return String(item.origin ?? "").toLowerCase().includes(query) || item.storageTypes.some((type) => String(type ?? "").toLowerCase().includes(query));
  });

  useEffect(() => {
    if (settingsPane !== "providers" || !providersLoaded || providerAdding || providerDraft.id) return;
    const connection = [...providerConnections].sort((a, b) => {
      const aName = providerDefinitions.find(provider => provider.key === a.providerKey)?.name || a.providerKey;
      const bName = providerDefinitions.find(provider => provider.key === b.providerKey)?.name || b.providerKey;
      return `${aName} ${a.label}`.localeCompare(`${bName} ${b.label}`);
    })[0];
    if (connection) setProviderDraft(providerConnectionDraft(connection));
  }, [settingsPane, providersLoaded, providerAdding, providerDraft.id, providerConnections, providerDefinitions]);
  const providerPanel = <ProviderConnectionsPane provider={provider} backToSettings={backToSettings} setDeleteTarget={setDeleteTarget} />;


  return (
    <>
      <section aria-label="Settings" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="shrink-0 border-b border-border px-4 py-3 sm:px-8 sm:py-4 sm:pr-12">
          <SettingsSearch key={String(open)} isHostAdmin={isHostAdmin} mobile={mobile} onSelect={openSettingsSearchResult} />
        </header>

        <UpdateStatusProbe isHostAdmin={Boolean(isHostAdmin)} onUpdateAvailableChange={setUpdateAvailable} />
        {mobile && mobileMenuOpen ? (
          <div ref={settingsContentRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto" data-slot="settings-mobile-menu">
            <div className="flex min-h-full flex-col gap-4 px-3 py-3">
              <nav aria-label="Settings categories" className="divide-y divide-border/60">
                {visibleSettingsTabs(isHostAdmin).map(tab => (
                  <SettingsTile key={tab.value} id={`settings-category-${tab.value}`}
                    title={settingsCategoryLabel(tab, isHostAdmin, updateAvailable)}
                    meta={tab.value === "admin" && isHostAdmin ? "Users and maintenance" : tab.value === "updates" && !isHostAdmin ? "Managed by your host administrator" : SETTINGS_CATEGORY_DESCRIPTIONS[tab.value]}
                    icon={settingsCategoryIcon(tab.value)}
                    onOpen={() => openSettingsCategory(tab.value)} />
                ))}
              </nav>
              <div className="mt-auto border-t border-border/60 pt-2 pb-[env(safe-area-inset-bottom)]">
                <SettingsExternalLinks />
              </div>
            </div>
          </div>
        ) : (
        <Tabs value={settingsTab} onValueChange={openSettingsCategory} className="min-h-0 flex-1 gap-0 lg:grid lg:items-stretch lg:grid-cols-[13rem_minmax(0,1fr)]">
          {mobile ? settingsPane === "tab" ? (
            <div className="shrink-0 border-b border-border px-4 py-1">
              <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" onClick={backToSettingsMenu}>
                <ArrowLeft aria-hidden="true" className="size-4" /> Back to Settings
              </button>
            </div>
          ) : null : (
          <div className="border-b border-border px-4 py-2 lg:hidden">
            <CustomSelect
              value={settingsTab}
              onValueChange={openSettingsCategory}
              ariaLabel="Settings section"
              className="h-10 w-full"
              options={visibleSettingsTabs(isHostAdmin).map(tab => ({ value: tab.value, label: settingsCategoryLabel(tab, isHostAdmin, updateAvailable) }))}
            />
          </div>
          )}
          <TabsList className="hidden h-auto w-full shrink-0 flex-wrap justify-start gap-1.5 rounded-none border-b border-border bg-muted/20 px-3 py-3 lg:flex lg:h-full lg:min-h-0 lg:flex-nowrap lg:flex-col lg:items-stretch lg:justify-start lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-3 lg:py-4">
           {visibleSettingsTabs(isHostAdmin).map((tab) => {
           const Icon = settingsCategoryIcon(tab.value);
           const label = settingsCategoryLabel(tab, isHostAdmin, updateAvailable);
           const expanded = settingsTab === tab.value;
           return (
           <Fragment key={tab.value}>
           <TabsTrigger
             value={tab.value}
             onClick={() => openSettingsCategory(tab.value)}
             className={cn(
               "min-h-10 w-full justify-start px-2.5 py-2.5 pl-4 has-data-[icon=inline-start]:pl-4 lg:h-auto lg:flex-none",
               tab.value === "updates" && updateAvailable && "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
             )}
           >
           <Icon data-icon="inline-start" />
           {label}
           </TabsTrigger>
           {expanded
           ? settingsOverviewSections(tab.value, isHostAdmin).map((item) => (
           <button
            key={item.id}
            type="button"
            className={cn(
            "ml-2 hidden w-[calc(100%-0.5rem)] truncate rounded-md border-l border-border/40 py-1 pl-4 pr-2.5 text-left text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground lg:block",
            SETTINGS_SECTION_TO_PANE[item.id] === settingsPane && "bg-muted/60 text-foreground",
            )}
            onClick={() => {
            const pane = SETTINGS_SECTION_TO_PANE[item.id];
            if (pane) {
            openSettingsPane(pane);
            return;
            }
            setSettingsPane("tab");
            setSettingsSearchTarget(item.id);
            }}
            >
           {item.label}
           </button>
           ))
           : null}
           </Fragment>
           );
           })}
          </TabsList>

          <div ref={settingsContentRef} className="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto">
 {settingsPane === "browser-storage" ? (
 <div
 className="flex h-full min-h-0 flex-col gap-5 px-6 py-6 sm:px-8 sm:py-8"
 data-slot="browser-storage-manager"
 >
 <button
 type="button"
 className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
 onClick={() => openSettingsPane("browser")}
 >
 <ArrowLeft className="size-3.5" />
 Back to Browser
 </button>
 <div className="flex items-start justify-between gap-3">
 <div>
 <h3 className="text-sm font-medium">Browser storage</h3>
 <p className="mt-1 text-xs text-muted-foreground">
 Persistent website sessions are stored privately for your account. Search the list and clear individual origins without scrolling General.
 </p>
 </div>
 <Button type="button" variant="destructive" size="sm" onClick={() => setBrowserStorageClearAll(true)} disabled={!browserStorage.length}>
 Clear all
 </Button>
 </div>
 <Input
 value={browserStorageQuery}
 onChange={(event) => setBrowserStorageQuery(event.target.value)}
 placeholder="Search websites"
 aria-label="Search stored websites"
 />
 {browserStorageLoading ? <p className="text-xs text-muted-foreground">Loading stored websites…</p> : null}
 {browserStorageError ? <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{browserStorageError}</p> : null}
 {!browserStorageLoading && !browserStorageError && !browserStorage.length ? (
 <p className="rounded-md border border-border/60 p-4 text-xs text-muted-foreground">No persistent website data stored yet.</p>
 ) : null}
 {!browserStorageLoading && !browserStorageError && browserStorage.length > 0 && filteredBrowserStorage.length === 0 ? (
 <p className="rounded-md border border-border/60 p-4 text-xs text-muted-foreground">No websites match that search.</p>
 ) : null}
 <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
 {filteredBrowserStorage.map((item) => {
   const expanded = expandedBrowserOrigin === item.origin;
   return (
   <div key={item.origin} className="rounded-md border border-border/60">
     <div className="flex items-center gap-3 p-3">
       <button
         type="button"
         className="flex min-w-0 flex-1 items-start gap-2 text-left"
         aria-expanded={expanded}
         onClick={() => setExpandedBrowserOrigin(expanded ? null : item.origin)}
       >
         <ChevronDown className={cn("mt-0.5 size-4 shrink-0 transition-transform", !expanded && "-rotate-90")} />
         <span className="min-w-0">
           <span className="block truncate text-sm">{item.origin}</span>
           <span className="mt-1 block text-[11px] text-muted-foreground">
             {item.storageTypes.join(" · ")} · {item.sizeBytes.toLocaleString("en")} bytes
           </span>
         </span>
       </button>
       <Button type="button" variant="outline" size="sm" onClick={() => setBrowserStorageDeleteTarget(item.origin)}>
         Clear
       </Button>
     </div>
     {expanded ? (
       <div className="space-y-4 border-t border-border/60 bg-muted/10 p-3">
         <div className="space-y-2">
           <p className="text-xs font-medium">Cookies</p>
           {item.cookies.length ? item.cookies.map((cookie) => (
             <div key={`${cookie.domain}:${cookie.path}:${cookie.name}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
               <span className="font-medium">{cookie.name}</span>
               <span className="text-muted-foreground">{cookie.domain}{cookie.path} · {cookie.size} bytes</span>
             </div>
           )) : <p className="text-xs text-muted-foreground">No cookies.</p>}
         </div>
         {(["localStorage", "sessionStorage"] as const).map((storageType) => (
           <div key={storageType} className="space-y-2">
             <p className="text-xs font-medium">{storageType}</p>
             {item[storageType].length ? item[storageType].map((entry) => (
               <div key={entry.key} className="grid gap-1 text-xs sm:grid-cols-[minmax(8rem,0.35fr)_minmax(0,1fr)]">
                 <span className="font-medium break-all">{entry.key}</span>
                 <span className="break-all text-muted-foreground">{entry.value}</span>
               </div>
             )) : <p className="text-xs text-muted-foreground">No entries available for an open page.</p>}
           </div>
         ))}
         <form className="space-y-2 border-t border-border/60 pt-3" onSubmit={(event) => { event.preventDefault(); void createBrowserStorage(item.origin); }}>
           <p className="text-xs font-medium">Add entry</p>
           <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
             <select
               value={browserStorageDraft.type}
               onChange={(event) => setBrowserStorageDraft((current) => ({ ...current, type: event.target.value as typeof current.type }))}
               className="h-9 rounded-md border border-input bg-background px-3 text-sm"
               aria-label="Storage entry type"
             >
               <option value="cookie">Cookie</option>
               <option value="localStorage">localStorage</option>
               <option value="sessionStorage">sessionStorage</option>
             </select>
             <Input value={browserStorageDraft.name} onChange={(event) => setBrowserStorageDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Name or key" aria-label="Storage entry name" />
           </div>
           <Input value={browserStorageDraft.value} onChange={(event) => setBrowserStorageDraft((current) => ({ ...current, value: event.target.value }))} placeholder="Value" aria-label="Storage entry value" />
           <Button type="submit" size="sm" disabled={browserStorageSaving || !browserStorageDraft.name.trim()}>
             {browserStorageSaving ? "Adding…" : "Add entry"}
           </Button>
         </form>
       </div>
     ) : null}
   </div>
   );
 })}
 </div>
 </div>
 ) : settingsPane === "model-chains" ? (
 <SettingsFeaturePane backLabel="Models" slot="model-chains-manager" onBack={() => backToSettings("settings-model-chains")}><ModelChainsPanel models={models}/></SettingsFeaturePane>
 ) : settingsPane === "providers" ? (
 providerPanel
 ) : settingsPane === "versions" ? (
 <SettingsFeaturePane
 backLabel="Models"
 title="CLI versions"
 description="Installed agent CLI and SDK versions on this server."
 slot="versions-manager"
 onBack={() => backToSettings("settings-versions")}
 >
 <CliVersionsPanel isHostAdmin={Boolean(isHostAdmin)} />
 </SettingsFeaturePane>
 ) : settingsPane === "memories" ? (
 <SettingsFeaturePane
 backLabel="Agent"
 slot="memories-manager"
 onBack={() => backToSettings("settings-memories")}
 >
<section className="flex flex-col gap-3">
                <div>
                  <h3 id="settings-memories" className="text-sm font-medium">Memories</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Global facts and preferences shared across chats. Projects manage their own memories in the Memories dialog; Include global memory controls whether their agents can read or write this list.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Add a memory…"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void addMemory();
                      }
                    }}
                  />
                  <Button
                    size="icon"
                    onClick={() => void addMemory()}
                    disabled={busy || !draft.trim()}
                    aria-label="Add memory"
                  >
                    <Plus className="size-4" />
                  </Button>
                </div>
                <ul className="flex flex-col gap-2">
                  {memories.length === 0 ? (
                    <li className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
                      No memories yet.
                    </li>
                  ) : (
                    memories.map((m) => (
                      <li
                        key={m.id}
                        className="group flex items-start gap-2 rounded-lg border border-border/60 bg-card/40 p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm whitespace-pre-wrap">
                            {m.content}
                          </p>
                          {m.tags && m.tags.length > 0 ? (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {m.tags.join(" · ")}
                            </p>
                          ) : null}
                        </div>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="opacity-100 sm:opacity-60 sm:group-hover:opacity-100"
                          onClick={() => void removeMemory(m.id)}
                          disabled={deletingMemoryIds.has(m.id)}
                          aria-label="Delete memory"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </li>
                    ))
                  )}
                </ul>
              </section>
 </SettingsFeaturePane>
 ) : settingsPane === "appearance" ? (
   <SettingsFeaturePane backLabel="General" title="Appearance" description="Choose a preset or create, import and export a custom JSON theme." slot="appearance-manager" onBack={() => backToSettings("settings-appearance")}>
     <AppearanceSettings />
   </SettingsFeaturePane>
 ) : settingsPane === "dictionary" ? (
   <SettingsFeaturePane backLabel="Voice & dictionary" title="Dictionary" description="Manage words and phrases for voice transcription." slot="voice-dictionary" onBack={() => openSettingsPane("voice")}>
     <VoiceDictionarySettings />
   </SettingsFeaturePane>
 ) : settingsPane === "agent-settings" ? (
   <SettingsFeaturePane backLabel="Agent" title="Runtime & recovery" description="Choose runtime limits and how agents recover from provider limits." slot="agent-settings" onBack={() => backToSettings("settings-agent-runtime")}>
     <AgentRuntimeSettings />
     <ProviderLimitSettings />
     <ProviderRetrySettings />
   </SettingsFeaturePane>
 ) : settingsPane === "application-logs" ? (
 <SettingsFeaturePane backLabel="General" title="Application logs" slot="application-logs" onBack={() => backToSettings("settings-application-logs")}>
   {open ? <SettingsApplicationLogs key={String(isHostAdmin)} isHostAdmin={isHostAdmin} /> : null}
 </SettingsFeaturePane>
 ) : settingsPane === "attachments" ? (
 <SettingsFeaturePane backLabel="General" title="Attachments" slot="attachment-settings" onBack={() => backToSettings("settings-attachments")}>
 <AttachmentSettings />
 </SettingsFeaturePane>
 ) : settingsPane === "subagent-model" ? (
 <SettingsFeaturePane backLabel="Agent" slot="subagent-model-settings" onBack={() => backToSettings("settings-subagent-model")}>
 <section className="flex flex-col gap-4">
                  <h3 id="settings-subagent-model" className="text-sm font-medium">Subagent model</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Optionally use one model for delegated subagents. When disabled, the agent chooses the model.
                  </p>
                  <div className="mt-3 flex items-center justify-between gap-4">
                    <p className="text-xs text-muted-foreground">Use a standard model</p>
                    <Button
                      type="button"
                      variant={subagentModelEnabled ? "default" : "outline"}
                      aria-pressed={subagentModelEnabled}
                      onClick={() => onSubagentModelEnabledChange(!subagentModelEnabled)}
                      className="shrink-0"
                    >
                      {subagentModelEnabled ? "On" : "Off"}
                    </Button>
                  </div>
                  <div className="mt-3 flex min-w-0 items-center gap-1">
                    <ModelPicker
                      models={models}
                      value={subagentModelId}
                      onValueChange={onSubagentModelIdChange}
                      favoriteModelKeys={favoriteModelKeys}
                      onToggleFavorite={onToggleFavoriteModel}
                      disabled={!subagentModelEnabled}
                      className="min-w-0 flex-1"
                    />
                    {modelForSelection(models, subagentModelId) ? (
                      <ModelOptionsMenu
                        model={modelForSelection(models, subagentModelId)!}
                        modelParams={subagentModelParams}
                        onModelParamsChange={onSubagentModelParamsChange}
                        className="opacity-100"
                      />
                    ) : null}
                  </div>
 </section>
 </SettingsFeaturePane>
 ) : settingsPane === "compression" ? (
 <SettingsFeaturePane backLabel="Agent" slot="compression-settings" onBack={() => backToSettings("settings-token-compression")}>
 <section className="flex flex-col gap-5">
                <div>
                  <h3 id="settings-token-compression" className="text-sm font-medium">Token compression</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Reduce noisy tool output and redundant context before it reaches the model.
                  </p>
                </div>
                <div className="flex items-center justify-between gap-4 rounded-lg border border-border/60 p-4">
                  <div>
                    <p className="text-sm font-medium">Enable compression</p>
                    <p className="mt-1 text-xs text-muted-foreground">Disabled by default and isolated per user.</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={compressionEnabled ? "default" : "outline"}
                    aria-pressed={compressionEnabled}
                    onClick={() => onCompressionSettingsChange({ enabled: !compressionEnabled })}
                  >
                    {compressionEnabled ? "On" : "Off"}
                  </Button>
                </div>
                <label className="flex flex-col gap-2 text-xs font-medium">
                  Mode
                  <select
                    value={compressionMode}
                    disabled={!compressionEnabled}
                    onChange={(event) => onCompressionSettingsChange({ mode: event.target.value as typeof compressionMode })}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm font-normal"
                  >
                    <option value="lite">Lite — low risk cleanup</option>
                    <option value="standard">Standard — prose condensation</option>
                    <option value="aggressive">Aggressive — stronger compression</option>
                    <option value="rtk">RTK — terminal and tool output</option>
                    <option value="stacked">Stacked — RTK + Caveman (recommended)</option>
                    <option value="ultra">Ultra — maximum context recovery</option>
                  </select>
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button type="button" variant={compressionToolResults ? "secondary" : "outline"} disabled={!compressionEnabled} onClick={() => onCompressionSettingsChange({ compressToolResults: !compressionToolResults })}>
                    Tool results: {compressionToolResults ? "On" : "Off"}
                  </Button>
                  <Button type="button" variant={compressionChatHistory ? "secondary" : "outline"} disabled={!compressionEnabled} onClick={() => onCompressionSettingsChange({ compressChatHistory: !compressionChatHistory })}>
                    Chat history: {compressionChatHistory ? "On" : "Off"}
                  </Button>
                </div>
                <div className="space-y-3 rounded-lg border border-border/60 p-4">
                  <div>
                    <p className="text-sm font-medium">Preview</p>
                    <p className="mt-1 text-xs text-muted-foreground">The sample is sent only for this preview and is never stored.</p>
                  </div>
                  <Textarea value={compressionPreview} onChange={(event) => setCompressionPreview(event.target.value)} placeholder="Paste a terminal log or verbose context sample…" rows={6} />
                  <Button
                    type="button"
                    size="sm"
                    disabled={!compressionPreview.trim() || compressionPreviewBusy}
                    onClick={async () => {
                      setCompressionPreviewBusy(true);
                      try {
                        const response = await fetch("/api/compression/preview", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ text: compressionPreview, mode: compressionMode }),
                        });
                        const data = await response.json() as typeof compressionPreviewResult & { error?: string };
                        if (!response.ok) throw new Error(data.error || "Preview failed");
                        setCompressionPreviewResult(data);
                      } catch (error) {
                        toast.error(error instanceof Error ? error.message : "Preview failed");
                      } finally {
                        setCompressionPreviewBusy(false);
                      }
                    }}
                  >
                    {compressionPreviewBusy ? "Analyzing…" : "Analyze preview"}
                  </Button>
                  {compressionPreviewResult ? (
                    <div className="rounded-md bg-muted/40 p-3 text-xs">
                      <p>{compressionPreviewResult.inputChars} → {compressionPreviewResult.outputChars} characters ({compressionPreviewResult.savingsPercent}% reduced)</p>
                      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-muted-foreground">{compressionPreviewResult.text}</pre>
                    </div>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  Aggressive and ultra modes can remove wording. Code blocks, URLs, paths and structured data are protected where possible.
                </p>
              </section>
 </SettingsFeaturePane>
 ) : settingsPane === "notifications" ? (
 <SettingsFeaturePane backLabel="General" slot="notification-settings" onBack={() => backToSettings("settings-notifications")}>
 <section className="flex flex-col gap-4">
                <div>
                  <h3 id="settings-notifications" className="text-sm font-medium">Notifications</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Get notified when the agent needs input or finishes a
                    response.
                  </p>
                </div>
                <RemoteNotificationSettings settings={notificationSettings} showFeedback={false} />
                <NotificationDeliverySettings settings={notificationSettings} onOpenDevices={() => openSettingsPane("remote-clients", "devices")} />
                <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-3">
                  <div>
                    <p className="text-xs text-muted-foreground">Sound cues</p>
                    <p className="mt-1 text-xs text-muted-foreground/70">
                      Play a sound when an agent finishes.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant={soundCuesEnabled ? "default" : "outline"}
                    aria-pressed={soundCuesEnabled}
                    onClick={() => onSoundCuesEnabledChange(!soundCuesEnabled)}
                    className="shrink-0"
                  >
                    {soundCuesEnabled ? "On" : "Off"}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="file"
                    accept="audio/*"
                    onChange={handleFinishSoundUpload}
                    aria-label="Upload custom finish sound"
                    className="min-w-0 flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={onTestFinishSound}
                    disabled={!soundCuesEnabled}
                  >
                    Test sound
                  </Button>
                  {finishSound ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => onFinishSoundChange(null)}
                    >
                      Remove custom sound
                    </Button>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {finishSound
                    ? `Custom sound: ${finishSound.name}`
                    : "No custom sound uploaded. The default completion sound plays when sound cues are on. Removing a custom file restores that default."}
                </p>
  <section aria-label="Notification devices" className="space-y-3 border-t border-border/60 pt-4">
    <h4 className="text-sm font-medium">Delivery devices</h4>
    {notificationSettings.clients.length ? notificationSettings.clients.map(client => (
      <div key={client.id} className="rounded-lg border border-border/60 p-3">
        <p className="text-sm font-medium">{client.name}</p>
        <p className="text-xs text-muted-foreground">{client.status}</p>
        <RemoteDeviceNotificationSwitch settings={notificationSettings} clientId={client.id} clientName={client.name} />
      </div>
    )) : notificationSettings.prefs ? <p className="text-xs text-muted-foreground">No remote clients enrolled yet. Connect a device to receive native alerts.</p> : null}
  </section>
</section>
 </SettingsFeaturePane>
 ) : settingsPane === "voice" ? (
 <SettingsFeaturePane backLabel="General" slot="voice-settings" onBack={() => backToSettings("settings-voice-input")}>
 <section className="flex flex-col gap-4">
                <div>
                  <h3 id="settings-voice-input" className="text-sm font-medium">Voice &amp; dictionary</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Choose how speech is transcribed before it is inserted into the composer.
                  </p>
                </div>
                <MicrophoneSettings browserTranscription={voiceProvider === "browser"} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Provider
                    <select
                      value={voiceProvider}
                      onChange={(event) => onVoiceInputSettingsChange({
                        provider: event.target.value as "openai" | "local" | "custom" | "browser",
                        ...(event.target.value === "browser" ? { realtime: true } : {}),
                      })}
                      className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                    >
                      <option value="openai">OpenAI</option>
                      <option value="local">Local</option>
                      <option value="browser">Browser transcription</option>
                      <option value="custom">Custom endpoint</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Model ID
                    <Input
                      value={voiceModelId}
                      onChange={(event) => onVoiceInputSettingsChange({ modelId: event.target.value })}
                      placeholder={voiceProvider === "openai" ? "whisper-1" : "model id"}
                    />
                  </label>
                </div>
                {voiceProvider === "openai" ? (
                  <div className="grid gap-2 rounded-lg border border-border/60 bg-muted/20 p-3 text-xs">
                    <p className="font-medium text-foreground">OpenAI presets</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="xs" variant={!voiceRealtime ? "secondary" : "outline"} onClick={() => onVoiceInputSettingsChange({ modelId: "whisper-1", realtime: false })}>
                        whisper-1
                      </Button>
                      <Button type="button" size="xs" variant={voiceRealtime ? "secondary" : "outline"} onClick={() => onVoiceInputSettingsChange({ modelId: "gpt-realtime-whisper", realtime: true })}>
                        GPT Realtime Whisper
                      </Button>
                    </div>
                  </div>
                ) : null}
                {voiceProvider === "custom" || voiceProvider === "local" ? (
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Transcription endpoint
                    <Input value={voiceEndpoint} onChange={(event) => onVoiceInputSettingsChange({ endpoint: event.target.value })} placeholder="http://127.0.0.1:9000/v1" />
                  </label>
                ) : null}
                {voiceProvider === "openai" || voiceProvider === "custom" ? (
                  <div className="grid gap-2 rounded-lg border border-border/60 p-3">
                    <label className="grid gap-1 text-xs text-muted-foreground">
                      API key
                      <Input
                        type="password"
                        value={voiceApiKey}
                        onChange={(event) => setVoiceApiKey(event.target.value)}
                        placeholder="Stored encrypted on the server"
                        autoComplete="new-password"
                      />
                    </label>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground">The key is never returned to the browser.</span>
                      <Button
                        type="button"
                        size="xs"
                        disabled={voiceKeyBusy || !voiceApiKey.trim()}
                        onClick={() => {
                          setVoiceKeyBusy(true);
                          void onVoiceApiKeySave(voiceApiKey).then(() => {
                            setVoiceApiKey("");
                            toast.success("Voice API key saved");
                          }).catch((error) => {
                            toast.error(error instanceof Error ? error.message : "Could not save voice API key.");
                          }).finally(() => setVoiceKeyBusy(false));
                        }}
                      >
                        {voiceKeyBusy ? "Saving…" : "Save key"}
                      </Button>
                    </div>
                  </div>
                ) : null}
                {voiceProvider === "custom" ? (
                  <label className="flex items-center justify-between gap-3 rounded-lg border border-border/60 p-3 text-xs">
                    <span>
                      <span className="block font-medium text-foreground">Streaming transcription</span>
                      <span className="text-muted-foreground">Show partial speech above the composer.</span>
                    </span>
                    <Button type="button" size="sm" variant={voiceRealtime ? "default" : "outline"} aria-pressed={voiceRealtime} onClick={() => onVoiceInputSettingsChange({ realtime: !voiceRealtime })}>
                      {voiceRealtime ? "On" : "Off"}
                    </Button>
                  </label>
                ) : null}
                <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-4">
                  <div>
                    <p className="text-xs font-medium">Microphone button</p>
                    <p className="text-xs text-muted-foreground">Enable voice input in the composer.</p>
                  </div>
                  <Button type="button" size="sm" variant={voiceInputEnabled ? "default" : "outline"} aria-pressed={voiceInputEnabled} onClick={() => onVoiceInputSettingsChange({ enabled: !voiceInputEnabled })}>
                    {voiceInputEnabled ? "On" : "Off"}
                  </Button>
                </div>
                <label className="grid max-w-xs gap-1 text-xs text-muted-foreground">
                  Maximum recording length (seconds)
                  <Input type="number" min={1} max={3600} value={voiceMaxDurationSeconds} disabled={!voiceInputEnabled} onChange={(event) => onVoiceInputSettingsChange({ maxDurationSeconds: Math.max(1, Math.min(3600, Number(event.target.value) || 300)) })} />
                </label>
                <SettingsTile id="settings-dictionary" title="Dictionary" meta="Add words and preferred spellings" icon={BookOpen} onOpen={() => openSettingsPane("dictionary")} />
              </section>
 </SettingsFeaturePane>
 ) : settingsPane === "browser" ? (
 <SettingsFeaturePane backLabel="General" slot="browser-settings" onBack={() => backToSettings("settings-browser")}>
 <section className="flex flex-col gap-4">
                <div>
                  <h3 id="settings-browser" className="text-sm font-medium">Browser</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Turn the embedded browser on or off, and set realtime preview, FPS, and the default viewport.
                  </p>
                </div>
                <BrowserSettingsControls
                  compact
                  browserEnabled={browserEnabled}
                  browserRealtime={browserRealtime}
                  browserFps={browserFps}
                  browserViewportWidth={browserViewportWidth}
                  browserViewportHeight={browserViewportHeight}
                  onChange={onBrowserSettingsChange}
                />
  <SettingsTile id="settings-browser-storage" title="Browser storage" meta={browserStorageError ? "Unavailable · open to retry" : browserStorageLoading ? "Loading…" : `${browserStorage.length} stored website${browserStorage.length === 1 ? "" : "s"}`} icon={Globe2} onOpen={() => openSettingsPane("browser-storage")} />
</section>
 </SettingsFeaturePane>

 ) : settingsPane === "usage" ? (
 <SettingsFeaturePane backLabel="Models" title="Usage" slot="usage-settings" onBack={() => backToSettings("settings-usage")}>
 <PlanUsagePanel snapshot={usageSnapshot} onRefresh={onRefreshUsage} />
 </SettingsFeaturePane>
 ) : settingsPane === "remote-clients" ? (
 <SettingsFeaturePane backLabel="Devices" slot="remote-client-settings" onBack={() => backToSettings("settings-remote-clients")}>
 <section className="flex flex-col gap-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 id="settings-remote-clients" className="text-sm font-medium">Remote Clients</h3>
                    <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
                      Clients use an outbound encrypted connection. New clients start in user access; administrative capabilities are never implicit.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    <DesktopDeviceSettings downloadInBrowser />
                    <Button type="button" size="action" onClick={() => setRemotePairStep("os")} disabled={remoteBusy}>
                      <Plus data-icon="inline-start" />
                      Add client
                    </Button>
                  </div>
                </div>
                <SettingsTile id="settings-device-notifications" title="Notifications" meta="Choose alerts, sounds and delivery devices" icon={Bell} onOpen={() => openSettingsPane("notifications", "general")} />
                <div className="rounded-lg border bg-card/40 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-medium">Global command allowlist</h4>
                      <p className="mt-1 text-xs text-muted-foreground">These exact commands are available to every device that has Run commands enabled.</p>
                    </div>
                    <Button type="button" size="sm" disabled={remoteGlobalAllowlistBusy || !remoteGlobalAllowlistLoaded} onClick={() => void saveGlobalRemoteAllowlist()}>
                      {remoteGlobalAllowlistBusy ? "Saving…" : "Save global list"}
                    </Button>
                  </div>
                  <Textarea
                    value={remoteGlobalAllowlistDraft}
                    disabled={!remoteGlobalAllowlistLoaded}
                    onChange={(event) => setRemoteGlobalAllowlistDraft(event.target.value)}
                    placeholder={"One exact command per line\ne.g. whoami"}
                    rows={3}
                    aria-label="Global command allowlist"
                    className="mt-3 font-mono text-xs"
                  />
                  {!remoteGlobalAllowlistLoaded && !remoteGlobalAllowlistError ? <p className="mt-2 text-xs text-muted-foreground">Loading global allowlist…</p> : null}
                  {remoteGlobalAllowlistError ? (
                    <div className="mt-2 flex items-center gap-2">
                      <p role="alert" className="text-xs text-destructive">{remoteGlobalAllowlistError}</p>
                      <Button type="button" size="sm" variant="outline" onClick={() => void loadGlobalRemoteAllowlist()}>Retry</Button>
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2">
                  {remoteClients.length ? remoteClients.map((client) => (
                    <div key={client.id} className="rounded-lg border bg-card/40 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2">
                          {String(client.os ?? "").toLowerCase().includes("win") ? <MicrosoftLogo className="mt-1 size-4 shrink-0 text-muted-foreground" /> : String(client.os ?? "").toLowerCase().includes("mac") ? <AppleLogo className="mt-1 size-4 shrink-0 text-muted-foreground" /> : <Server className="mt-1 size-4 shrink-0 text-muted-foreground" />}
                          <div className="min-w-0">
                          <Input
                           key={`${client.id}:${client.name}`}
                            defaultValue={client.name}
                            aria-label={`Custom name for ${client.name}`}
                            className="h-7 max-w-[16rem] border-transparent px-0 text-sm font-medium shadow-none focus-visible:border-input focus-visible:px-2"
                            onBlur={(event) => void renameRemoteClient(client, event.target.value)}
                          />
                          <p className="text-xs text-muted-foreground">
                            {client.hostname || "Unknown host"} · {client.os || "Unknown OS"} · {client.architecture || "unknown arch"}
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            <Badge variant={client.permissionMode === "admin" ? "default" : "outline"}>
                              {client.permissionMode === "admin" ? "Admin / system access" : "User access · no administrator rights"}
                            </Badge>
                            <Badge variant="outline">{client.policy.mode === "full_access" ? "Full Access" : `${client.policy.permissions.length} permissions enabled`}</Badge>
                            {client.capabilities?.includes("desktop_gui") ? <Badge variant="outline">Computer Use {client.policy.permissions.includes("computer_use") ? "on" : "off"}</Badge> : null}
                            {desktopStatusById[client.id] ? <Badge variant={desktopStatusById[client.id].available ? "outline" : "secondary"}>{desktopStatusById[client.id].available ? "Desktop ready" : "Needs OS permissions"}</Badge> : null}
                          </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className={`size-2 rounded-full ${client.status === "online" ? "bg-emerald-500" : "bg-muted-foreground/40"}`} title={client.status} />
                          <RemotePermissionsEditor client={client} onSave={updateRemotePolicy} desktopStatus={desktopStatusById[client.id]} desktopBusy={desktopStatusBusyId === client.id} onCheckDesktop={(prompt) => checkDesktopPermissions(client, prompt)} />
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild><Button type="button" size="icon-xs" variant="ghost" className="max-md:min-h-11 max-md:min-w-11" aria-label={`Manage ${client.name}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => void testRemoteConnection(client)}>Test connection</DropdownMenuItem>
                              {client.capabilities?.includes("desktop_gui") ? <DropdownMenuItem onClick={() => void checkDesktopPermissions(client)}>Check desktop permissions</DropdownMenuItem> : null}
                              <DropdownMenuItem className="text-destructive" onClick={() => setRemoteClientDeleteTarget(client)}>Remove client</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                        <span>{client.status}</span>
                        {client.version ? <span>v{client.version}</span> : null}
                        {client.lastSeenAt ? <span>seen {new Date(client.lastSeenAt).toLocaleString("en")}</span> : null}
                      </div>

                    </div>
                  )) : (
                    <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">No remote clients enrolled yet.</p>
                  )}
                </div>
              </section>
 </SettingsFeaturePane>
 ) : isHostAdmin && settingsPane === "users" ? (
 <SettingsFeaturePane backLabel="Admin" title="Users" slot="users-settings" onBack={() => backToSettings("settings-users")}>
 <AdminUsersPanel />
 </SettingsFeaturePane>
 ) : settingsPane === "archived" ? (
 <SettingsFeaturePane backLabel="Chats" slot="archived-chat-settings" onBack={() => backToSettings("settings-archived")}>
 <section className="flex flex-col gap-4">
                <div>
                  <h3 id="settings-archived" className="flex items-center gap-2 text-sm font-medium">
                    <Archive className="size-4 text-muted-foreground" />
                    Archived chats
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Archived chats disappear from the sidebar but remain available in chat search.
                  </p>
                </div>
                {!archivedChatsLoaded ? (
                  <div className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
                    Loading archived chats…
                  </div>
                ) : archivedChatsError ? (
                  <LoadError message={archivedChatsError} onRetry={() => void loadArchivedChats()} />
                ) : archivedChats.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
                    No archived chats.
                  </div>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {archivedChats.map((chat) => (
                      <li
                        key={chat.id}
                        className="flex items-center gap-3 rounded-lg border border-border/60 bg-card/40 p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{chat.title || "Untitled"}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            Archived chat
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void updateArchivedChat(chat.id, false)}
                        >
                          <ArchiveRestore className="size-3.5" />
                          Restore
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Delete ${chat.title || "archived chat"}`}
                          onClick={() => void deleteArchivedChat(chat.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                </section>
 </SettingsFeaturePane>
 ) : settingsPane === "deleted" ? (
 <SettingsFeaturePane backLabel="Chats" slot="deleted-chat-settings" onBack={() => backToSettings("settings-deleted")}>
 <RecentlyDeletedChats onChatsChanged={onChatsChanged} />
 </SettingsFeaturePane>
 ) : settingsPane === "shared" ? (
 <SettingsFeaturePane backLabel="Chats" slot="shared-chat-settings" onBack={() => backToSettings("settings-shared")}>
 <section className="flex flex-col gap-4"><div>
                  <div>
                    <h3 id="settings-shared" className="flex items-center gap-2 text-sm font-medium">
                      <Link2 className="size-4 text-muted-foreground" />
                      Shared chats
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Manage active read-only links for your chats.
                    </p>
                    {publicBaseUrl.state !== "configured" ? <div className="mt-2"><PublicShareUrlHint /></div> : null}
                  </div>
                  {!archivedChatsLoaded ? <p role="status" className="py-6 text-sm text-muted-foreground">Loading shared chats…</p> : archivedChatsError ? (
                    <LoadError message={archivedChatsError} onRetry={() => void loadArchivedChats()} />
                  ) : sharedChats.length === 0 ? (
                    <div className="mt-3 rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                      No active shared chats.
                    </div>
                  ) : (
                    <ul className="mt-3 flex flex-col gap-2">
                      {sharedChats.map((chat) => (
                        <li key={chat.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-card/40 p-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{chat.title || "Untitled"}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {chat.share?.passwordProtected ? "Password protected" : "Public link"}
                            </p>
                          </div>
                          {chat.share && publicBaseUrl.state === "configured" ? (
                            <a
                              href={chatShareUrl(publicBaseUrl, chat.share.id) ?? undefined}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-accent"
                            >
                              <Link2 className="size-3.5" />
                              Open link
                            </a>
                          ) : null}
                          <Button type="button" size="sm" variant="outline" onClick={() => void deactivateShare(chat)}>
                            Deactivate
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
 </SettingsFeaturePane>
 ) : isHostAdmin && settingsPane === "admin-tool-policy" ? (
 <SettingsFeaturePane backLabel="Admin" title="Security & permissions" slot="admin-tool-policy" onBack={() => backToSettings("settings-admin-tool-policy")}>
   <AdminToolPolicyPanel />
 </SettingsFeaturePane>
 ) : isHostAdmin && settingsPane === "maintenance" ? (
 <SettingsFeaturePane backLabel="Admin" slot="maintenance-settings" onBack={() => backToSettings("settings-maintenance")}>
 <div className="mt-3 border-t border-destructive/30 pt-4">
                    <h3 id="settings-maintenance" className="text-sm font-medium">Metis maintenance</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Review server updates or reset Metis account data.
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <Button type="button" variant="outline" onClick={() => openSettingsPane("updates", "updates")}>
                        <RefreshCw data-icon="inline-start" />
                        Open update settings
                      </Button>
                      <Button type="button" variant="destructive" onClick={() => setResetMetisOpen(true)}>
                        <RotateCcw data-icon="inline-start" />
                        Reset account
                      </Button>
                    </div>
                  </div>
 </SettingsFeaturePane>
 ) : settingsPane === "passkeys" ? (
 <SettingsFeaturePane backLabel="Security" title="Passkeys" slot="passkey-settings" onBack={() => backToSettings("settings-passkeys")}>
  <PasskeySettings />
 </SettingsFeaturePane>
 ) : settingsPane === "credential-vault" ? (
 <SettingsFeaturePane backLabel="Security" title="Credential vault" slot="credential-vault-settings" onBack={() => backToSettings("settings-credential-vault")}>
  <NamedVaultEntriesPanel />
 </SettingsFeaturePane>
 ) : settingsPane === "updates" ? (
 <SettingsFeaturePane backLabel="Updates" slot="update-settings" onBack={() => backToSettings("settings-update-preferences")}>
 <UpdateSettingsPanel
    isHostAdmin={Boolean(isHostAdmin)}
    onUpdateAvailableChange={setUpdateAvailable}
  />
 </SettingsFeaturePane>
 ) : (
 <>

<TabsContent value="security" className="mt-0">
 <SettingsOverview title="Security">
  <SettingsTile id="settings-passkeys" title="Passkeys" meta="Manage PIN, fingerprint and security key sign-in" icon={KeyRound} onOpen={() => openSettingsPane("passkeys")} />
  <SettingsTile id="settings-credential-vault" title="Credential vault" meta="Manage named vault entries" icon={ShieldCheck} onOpen={() => openSettingsPane("credential-vault")} />
 </SettingsOverview>
</TabsContent>
<TabsContent value="general" className="mt-0">
 <SettingsOverview title="General">
  <SettingsTile id="settings-appearance" title="Appearance" meta={appearance.ready ? appearance.theme.name : "Loading…"} icon={Palette} onOpen={() => openSettingsPane("appearance")} />
  <SettingsTile id="settings-attachments" title="Attachments" meta={<AttachmentSettings summary />} icon={Paperclip} onOpen={() => openSettingsPane("attachments")} />
  <SettingsTile id="settings-notifications" title="Notifications" meta={notificationSettings.error ? "Unavailable · open to retry" : !notificationSettings.prefs ? "Loading…" : `Sounds ${soundCuesEnabled ? "on" : "off"} · ${notificationSettings.prefs.remoteClientIds.length} delivery devices`} icon={Bell} onOpen={() => openSettingsPane("notifications")} />
  <SettingsTile id="settings-voice-input" title="Voice & dictionary" meta={voiceInputEnabled ? `On · ${voiceModelId || "Transcription settings"}` : "Voice input off"} icon={Mic} onOpen={() => openSettingsPane("voice")} />
  <SettingsTile id="settings-browser" title="Browser" meta={browserEnabled ? `On · ${browserViewportWidth} × ${browserViewportHeight}` : "Browser workspace off"} icon={Globe2} onOpen={() => openSettingsPane("browser")} />
  <SettingsTile id="settings-application-logs" title="Application logs" meta="View recent errors, warnings, and info" icon={ListFilter} onOpen={() => openSettingsPane("application-logs")} />
  {!mobile ? <SettingsExternalLinks /> : null}
 </SettingsOverview>
</TabsContent>
<TabsContent value="models" className="mt-0">
 <SettingsOverview title="Models">
  <SettingsTile id="settings-usage" title="Usage" meta={usageSnapshot?.providers.length ? `${usageSnapshot.providers.length} providers · quotas and reset times` : "Provider quotas and reset times"} icon={Gauge} onOpen={() => openSettingsPane("usage")} />
  <SettingsTile id="settings-providers" title="AI providers and connections" meta={providersLoaded ? `${providerConnections.length} connection${providerConnections.length === 1 ? "" : "s"}` : "Loading…"} icon={KeyRound} onOpen={() => openSettingsPane("providers")} />
  <SettingsTile id="settings-model-chains" title="Model Chains" meta="Ordered models with usage and availability fallback" icon={Link2} onOpen={() => openSettingsPane("model-chains")} />
  <SettingsTile id="settings-versions" title="CLI versions" meta="Installed agent CLI and SDK versions" icon={Download} onOpen={() => openSettingsPane("versions")} />
 </SettingsOverview>
</TabsContent>
<TabsContent value="agent" className="mt-0">
 <SettingsOverview title="Agent">
  <SettingsTile id="settings-agent-runtime" title="Runtime & recovery" meta="Runtime limits, provider waits and retries" icon={Settings2} onOpen={() => openSettingsPane("agent-settings")} />
  <SettingsTile id="settings-subagent-model" title="Subagent model" meta={subagentModelEnabled ? modelForSelection(models, subagentModelId)?.displayName || "Selected model unavailable" : "Agent chooses the model"} icon={Puzzle} onOpen={() => openSettingsPane("subagent-model")} />
  <SettingsTile id="settings-token-compression" title="Token compression" meta={compressionEnabled ? `On · ${compressionMode}` : "Off"} icon={Gauge} onOpen={() => openSettingsPane("compression")} />
  <SettingsTile id="settings-memories" title="Memories" meta={memories.length ? `${memories.length} ${memories.length === 1 ? "memory" : "memories"}` : "No memories yet"} icon={Brain} onOpen={() => openSettingsPane("memories")} />
 </SettingsOverview>
</TabsContent>
<TabsContent value="devices" className="mt-0">
 <SettingsOverview title="Devices">
  <SettingsTile id="settings-remote-clients" title="Remote clients" meta="Connected devices, permissions and pairing" icon={Monitor} onOpen={() => openSettingsPane("remote-clients")} />
  <SettingsTile id="settings-device-notifications-link" title="Notifications" meta="Alerts, sounds and delivery devices" icon={Bell} onOpen={() => openSettingsPane("notifications", "general")} />
 </SettingsOverview>
</TabsContent>
<TabsContent value="chats" className="mt-0">
 <SettingsOverview title="Chats">
  <SettingsTile id="settings-archived" title="Archived chats" meta={archivedChatsError ? "Unavailable · open to retry" : archivedChatsLoaded ? `${archivedChats.length} archived chat${archivedChats.length === 1 ? "" : "s"}` : "Restore or remove archived chats"} icon={Archive} onOpen={() => openSettingsPane("archived")} />
  <SettingsTile id="settings-deleted" title="Recently deleted" meta="Restore or permanently delete removed chats" icon={Trash2} onOpen={() => openSettingsPane("deleted")} />
  <SettingsTile id="settings-shared" title="Shared chats" meta="Manage read-only chat links" icon={Link2} onOpen={() => openSettingsPane("shared")} />
  {onTranscriptImported && <ChatTranscriptImport onImported={onTranscriptImported} renderTrigger={openImport =>
    <SettingsTile id="settings-import-transcript" title="Import transcript" meta="Review and import a local chat transcript" icon={FileUp} onOpen={openImport} />
  } />}
 </SettingsOverview>
</TabsContent>
<TabsContent value="admin" className="mt-0">
 <SettingsOverview title="Admin">
  {isHostAdmin ? <SettingsTile id="settings-admin-tool-policy" title="Security & permissions" meta="Tool access and approvals" icon={ShieldCheck} onOpen={() => openSettingsPane("admin-tool-policy")} /> : null}
  {isHostAdmin ? <SettingsTile id="settings-users" title="Users" meta="Accounts and access" icon={Users} onOpen={() => openSettingsPane("users")} /> : null}

  {isHostAdmin ? <SettingsTile id="settings-maintenance" title="Maintenance" meta="Server updates and data reset" icon={Settings2} onOpen={() => openSettingsPane("maintenance")} /> : null}
 </SettingsOverview>
</TabsContent>
<TabsContent value="updates" className="mt-0">
 <SettingsOverview title="Updates">
  <SettingsTile id="settings-update-preferences" title="Updates" meta={isHostAdmin ? updateAvailable ? "Update available" : "Update channels, schedule and history" : "Available to host administrators"} icon={RefreshCw} onOpen={() => openSettingsPane("updates")} />
 </SettingsOverview>
</TabsContent>
 </>
 )}
          </div>
        </Tabs>
        )}
      </section>
      <Dialog open={remotePairStep !== "idle"} onOpenChange={(value) => !value && setRemotePairStep("idle")}>
        <DialogContent className="box-border w-[calc(100vw_-_2rem)] max-w-[calc(100vw_-_2rem)] gap-0 overflow-x-hidden overflow-y-auto rounded-2xl p-0 sm:w-[min(56rem,calc(100vw_-_2rem))] sm:max-w-[min(56rem,calc(100vw_-_2rem))]">
          <div className="min-w-0 w-full max-w-full space-y-5 p-6">
          <DialogHeader>
            <DialogTitle>Connect a remote client</DialogTitle>
            <DialogDescription>
              Pair a device with this account and keep it available for terminal sessions.
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground" aria-label="Remote client setup progress">
            {["Choose OS", "Install", "Connected"].map((label, index) => {
              const activeIndex = remotePairStep === "os" ? 0 : remotePairStep === "install" ? 1 : 2;
              const complete = index < activeIndex;
              return (
                <div key={label} className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-medium", index <= activeIndex ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                    {complete ? <Check className="size-3" /> : index + 1}
                  </span>
                  <span className={cn("truncate", index <= activeIndex && "text-foreground")}>{label}</span>
                  {index < 2 ? <span className="mx-1 h-px flex-1 bg-border" /> : null}
                </div>
              );
            })}
          </div>
          {remotePairStep === "os" ? (
            <div className="space-y-4 pt-1">
              <div className="space-y-2" role="radiogroup" aria-label="Permission mode">
                <p className="text-sm font-medium">Permission mode</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([["user", "User access", "User files, processes, and allowed directories only. No UAC prompt."], ["admin", "Admin / system access", "For all users. UAC required; system actions stay capability-gated and confirmation-gated."]] as const).map(([value, label, description]) => (
                    <button key={value} type="button" role="radio" aria-checked={remotePermissionMode === value} onClick={() => setRemotePermissionMode(value)} className={cn("rounded-xl border p-3 text-left transition-colors", remotePermissionMode === value ? "border-primary bg-primary/5" : "border-border/60 hover:bg-muted/50")}>
                      <span className="block text-sm font-medium">{label}</span><span className="mt-1 block text-xs text-muted-foreground">{description}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {([
                ["linux", "Linux", Server],
                ["windows", "Windows", MicrosoftLogo],
                ["macos", "macOS", AppleLogo],
              ] as const).map(([value, label, Icon]) => (
                <Button key={value} type="button" variant="outline" className="h-24 flex-col gap-2 rounded-xl" onClick={() => void createRemoteEnrollment(value)} disabled={remoteBusy}>
                  <Icon className="size-8" />
                  <span>{label}</span>
                </Button>
              ))}
              </div>
            </div>
          ) : remotePairStep === "install" ? (
            <div className="min-w-0 space-y-4 rounded-xl border border-border/60 bg-muted/20 p-4">
              {remoteInstallerUrls.length > 0 ? (
                <>
                  <div>
                    <p className="flex items-center gap-2 text-sm font-medium"><Monitor className="size-4 text-primary" /> Install the {remotePlatform === "macos" ? "macOS" : remotePlatform === "linux" ? "Linux" : "Windows"} app</p>
                    <p className="mt-1 text-xs text-muted-foreground">Install Metis, open Metis → Device settings, then enter this server URL and pairing code. The code expires after 15 minutes. {remotePlatform === "windows" && remotePermissionMode === "admin" ? "For admin access, start the app as administrator and confirm UAC." : remotePlatform === "macos" ? "Drag the app into Applications. Desktop control needs Screen Recording and Accessibility permissions." : remotePlatform === "linux" ? "Make the AppImage executable and open it. Desktop control needs an X11 session, xdotool, wmctrl and ImageMagick." : "User access runs without administrator rights."}</p>
                  </div>
                  <RemoteClientInstallActions installers={remoteInstallerUrls} />
                  {remotePlatform === "macos" ? (
                    <div className="space-y-2 rounded-lg border border-border/70 bg-background p-3">
                      <p className="text-sm font-medium">Is it saying “damaged”?</p>
                      <p className="text-xs text-muted-foreground">If macOS blocks this unsigned build, verify that you downloaded it from Metis-Apps. To remove its quarantine flag, run this in Terminal, then open the app:</p>
                      <div className="flex gap-2">
                        <Input readOnly value={'xattr -cr "/Applications/Metis.app"'} aria-label="Fix damaged macOS app command" className="font-mono text-xs" />
                        <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText('xattr -cr "/Applications/Metis.app"')}>Copy</Button>
                      </div>
                    </div>
                  ) : null}
                  <div className="space-y-2">
                    <p className="text-xs font-medium">Server URL</p>
                    <div className="flex gap-2"><Input readOnly value={remoteServerUrl} aria-label="Server URL" /><Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(remoteServerUrl)}>Copy</Button></div>
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-medium">Pairing code</p>
                    <div className="flex gap-2"><Input readOnly value={remotePairToken} aria-label="Pairing code" className="font-mono" /><Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(remotePairToken)}>Copy</Button></div>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <p className="flex items-center gap-2 text-sm font-medium"><Monitor className="size-4 text-primary" /> Install the client</p>
                    <p className="mt-1 text-xs text-muted-foreground">Run this command on the device you want to connect. The installer includes Node.js and verifies the connection.</p>
                  </div>
                  <div className="w-full min-w-0 max-w-full overflow-hidden">
                    <Textarea readOnly value={remoteCommands?.[remotePlatform] || remoteCommand} className="block min-h-32 w-full min-w-0 max-w-full resize-y overflow-auto [field-sizing:fixed] bg-background font-mono text-xs" />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => void copyRemoteCommand()}>Copy install command</Button>
                  </div>
                </>
              )}
              <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status" aria-live="polite">
                <RefreshCw className="size-3.5 animate-spin" />
                Waiting for the device to connect…
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-6 text-center">
              <div className="relative flex size-16 items-center justify-center">
                <span className="absolute inset-0 rounded-full border border-emerald-500/20 animate-in fade-in zoom-in-75 duration-500" />
                <span className="relative flex size-12 items-center justify-center rounded-full border-2 border-emerald-500 text-emerald-500 animate-in zoom-in-50 duration-500">
                  <Check className="size-6 animate-in zoom-in-50 delay-150 duration-500" strokeWidth={3} />
                </span>
              </div>
              <div><p className="text-sm font-medium">Connected</p><p className="mt-1 text-xs text-muted-foreground">The remote client is ready to use. You can close this window.</p></div>
              <Button type="button" onClick={() => setRemotePairStep("idle")}>Done</Button>
            </div>
          )}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(remoteClientDeleteTarget)}
        onOpenChange={(open) => !open && setRemoteClientDeleteTarget(null)}
        title="Remove remote client?"
        description={remoteClientDeleteTarget ? `Remove “${remoteClientDeleteTarget.name}” from this dashboard? The local client must still be uninstalled separately.` : ""}
        confirmLabel="Remove client"
        onConfirm={() => remoteClientDeleteTarget ? revokeRemoteClient(remoteClientDeleteTarget) : undefined}
      />
      <ConfirmDialog
      open={Boolean(deleteTarget)}
      onOpenChange={(open) => !open && setDeleteTarget(null)}
      title="Delete provider connection?"
      description={`Delete “${deleteTarget?.item.label || "this connection"}”? This action cannot be undone.`}
      confirmLabel="Delete"
      onConfirm={() => {
        if (!deleteTarget) return;
        return deleteProviderConnection(deleteTarget.item);
      }}
      />
      <ConfirmDialog
        open={Boolean(browserStorageDeleteTarget)}
        onOpenChange={(open) => !open && setBrowserStorageDeleteTarget(null)}
        title="Clear website data?"
        description={browserStorageDeleteTarget ? `All persistent browser data for “${browserStorageDeleteTarget}” will be removed.` : ""}
        confirmLabel="Clear data"
        onConfirm={async () => {
          if (!browserStorageDeleteTarget) return;
          await clearBrowserStorage(browserStorageDeleteTarget);
          setBrowserStorageDeleteTarget(null);
        }}
      />
      <ConfirmDialog
        open={browserStorageClearAll}
        onOpenChange={setBrowserStorageClearAll}
        title="Clear all browser data?"
        description="This logs you out of every website in the embedded browser and cannot be undone."
        confirmLabel="Clear everything"
        onConfirm={async () => {
          await clearBrowserStorage();
          setBrowserStorageClearAll(false);
        }}
      />
      <ConfirmDialog
        open={resetMetisOpen}
        onOpenChange={setResetMetisOpen}
        title="Reset all Metis data?"
        description="This permanently removes chats, notes, memories, provider credentials, MCP servers, workflows, browser data, automations, remote clients, jobs and usage history. User accounts and the base installation remain. You will be signed out and must set up Metis again."
        confirmLabel="Reset everything"
        onConfirm={async () => {
          if (onResetMetis) await onResetMetis();
        }}
      />
    </>
  );
}
