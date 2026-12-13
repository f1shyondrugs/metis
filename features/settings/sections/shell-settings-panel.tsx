"use client";
import { saveFinishSound } from "@/features/settings/sections/finish-sound-storage";
import { SettingsPanel } from "@/features/app-shell/shell-route-views";

type ShellSettingsPanelProps = {
  state: {
    settingsOpen: boolean;
    isMobileSettings: boolean;
    settingsTab: string;
    settingsSectionRequest: string | null;
    memories: import("@/features/agents/memories-panel").MemoryItem[];
    soundCuesEnabled: boolean;
    voiceInputEnabled: boolean;
    voiceMaxDurationSeconds: number;
    voiceProvider: "local" | "browser" | "openai" | "custom";
    voiceModelId: string;
    voiceRealtime: boolean;
    voiceEndpoint: string;
    browserEnabled: boolean;
    browserRealtime: boolean;
    browserFps: number;
    browserDefaultViewport: { width: number; height: number; };
    compressionEnabled: boolean;
    compressionMode: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
    compressionToolResults: boolean;
    compressionChatHistory: boolean;
    models: import("@/shared/model-picker/model-types").ModelInfo[];
    favoriteModelKeys: string[];
    subagentModelEnabled: boolean;
    subagentModelId: string;
    subagentModelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
    finishSound: import("@/features/settings/sections/finish-sound-types").FinishSound | null;
    planUsageSnapshot: import("@/shared/domain/account/usage-display").UsageSnapshot | null;
    status: import("@/features/account/account-shell-contract").StatusPayload | null;
  };
  actions: {
    setSettingsOpen: (open: boolean) => void;
    setSettingsTab: React.Dispatch<React.SetStateAction<string>>;
    setSettingsSectionRequest: React.Dispatch<React.SetStateAction<string | null>>;
    setSoundCuesEnabled: React.Dispatch<React.SetStateAction<boolean>>;
    saveVoiceApiKey: (apiKey: string) => Promise<void>;
    updateVoiceInputSettings: (next: { enabled?: boolean | undefined; maxDurationSeconds?: number | undefined; provider?: "local" | "browser" | "openai" | "custom" | undefined; modelId?: string | undefined; realtime?: boolean | undefined; endpoint?: string | undefined; connectionId?: string | undefined; }) => void;
    updateBrowserSettings: (next: { browserEnabled?: boolean | undefined; browserRealtime?: boolean | undefined; browserFps?: number | undefined; browserViewportWidth?: number | undefined; browserViewportHeight?: number | undefined; }) => void;
    updateCompressionSettings: (next: { enabled?: boolean | undefined; mode?: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked" | undefined; compressToolResults?: boolean | undefined; compressChatHistory?: boolean | undefined; }) => void;
    toggleFavoriteModel: (modelKey: string) => void;
    updateSubagentModelEnabled: (enabled: boolean) => void;
    updateSubagentModelId: (nextId: string) => void;
    updateSubagentModelParams: (next: import("@/shared/model-picker/model-types").ModelParamSelection[]) => void;
    setFinishSound: React.Dispatch<React.SetStateAction<import("@/features/settings/sections/finish-sound-types").FinishSound | null>>;
    playFinishSound: () => void;
    loadMemories: () => Promise<void>;
    setMemories: React.Dispatch<React.SetStateAction<import("@/features/agents/memories-panel").MemoryItem[]>>;
    loadChats: () => Promise<void>;
    loadChat: (id: string) => Promise<boolean>;
    refreshPlanUsage: (force?: boolean) => Promise<void>;
    loadModels: () => Promise<void>;
    loadModes: () => Promise<void>;
    refreshStatus?: () => Promise<void>;
  };
};

export function ShellSettingsPanel({ state, actions }: ShellSettingsPanelProps) {
  const {
    settingsOpen, isMobileSettings, settingsTab, settingsSectionRequest, memories, soundCuesEnabled,
    voiceInputEnabled, voiceMaxDurationSeconds, voiceProvider, voiceModelId, voiceRealtime,
    voiceEndpoint, browserEnabled, browserRealtime, browserFps, browserDefaultViewport,
    compressionEnabled, compressionMode, compressionToolResults, compressionChatHistory, models,
    favoriteModelKeys, subagentModelEnabled, subagentModelId, subagentModelParams, finishSound,
    planUsageSnapshot, status,
  } = state;
  const {
    setSettingsOpen, setSettingsTab, setSettingsSectionRequest, setSoundCuesEnabled, saveVoiceApiKey,
    updateVoiceInputSettings, updateBrowserSettings, updateCompressionSettings, toggleFavoriteModel,
    updateSubagentModelEnabled, updateSubagentModelId, updateSubagentModelParams, setFinishSound,
    playFinishSound, loadMemories, setMemories, loadChats, loadChat, refreshPlanUsage, loadModels, loadModes, refreshStatus,
  } = actions;
  return (
settingsOpen ? (
      <SettingsPanel
        mobile={isMobileSettings}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settingsTab={settingsTab}
        onSettingsTabChange={setSettingsTab}
        sectionRequest={settingsSectionRequest}
        onSectionRequestHandled={() => setSettingsSectionRequest(null)}
        memories={memories}
        soundCuesEnabled={soundCuesEnabled}
        onSoundCuesEnabledChange={setSoundCuesEnabled}
        voiceInputEnabled={voiceInputEnabled}
        voiceMaxDurationSeconds={voiceMaxDurationSeconds}
        voiceProvider={voiceProvider}
        voiceModelId={voiceModelId}
        voiceRealtime={voiceRealtime}
        voiceEndpoint={voiceEndpoint}
        onVoiceApiKeySave={saveVoiceApiKey}
        onVoiceInputSettingsChange={updateVoiceInputSettings}
        browserEnabled={browserEnabled}
        browserRealtime={browserRealtime}
        browserFps={browserFps}
        browserViewportWidth={browserDefaultViewport.width}
        browserViewportHeight={browserDefaultViewport.height}
        onBrowserSettingsChange={updateBrowserSettings}
        compressionEnabled={compressionEnabled}
        compressionMode={compressionMode}
        compressionToolResults={compressionToolResults}
        compressionChatHistory={compressionChatHistory}
        onCompressionSettingsChange={updateCompressionSettings}
        models={models}
        favoriteModelKeys={favoriteModelKeys}
        onToggleFavoriteModel={toggleFavoriteModel}
        subagentModelEnabled={subagentModelEnabled}
        onSubagentModelEnabledChange={updateSubagentModelEnabled}
        subagentModelId={subagentModelId}
        onSubagentModelIdChange={updateSubagentModelId}
        subagentModelParams={subagentModelParams}
        onSubagentModelParamsChange={updateSubagentModelParams}
        finishSound={finishSound}
        onFinishSoundChange={(sound) => {
          setFinishSound(sound);
          saveFinishSound(sound);
        }}
        onTestFinishSound={playFinishSound}
        onMemoriesChanged={() => void loadMemories()}
        onMemoryDeleted={(id) => setMemories((current) => current.filter((memory) => memory.id !== id))}
        onChatsChanged={() => void loadChats()}
        onTranscriptImported={id => { setSettingsOpen(false); void loadChats(); void loadChat(id); }}
        usageSnapshot={planUsageSnapshot}
        onRefreshUsage={() => refreshPlanUsage(true)}
        onModelsChanged={() => { void loadModels(); void refreshStatus?.(); }}
        onModesChanged={() => void loadModes()}
        isHostAdmin={Boolean(status?.isHostAdmin)}
      />
  ) : null
  );
}
