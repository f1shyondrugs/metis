"use client";


type createSessionPreferenceActionsBindings = {
  setBrowserEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setBrowserRealtime: React.Dispatch<React.SetStateAction<boolean>>;
  setBrowserFps: React.Dispatch<React.SetStateAction<number>>;
  setBrowserDefaultViewport: React.Dispatch<React.SetStateAction<{ width: number; height: number; }>>;
  setCompressionEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setCompressionMode: React.Dispatch<React.SetStateAction<"lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked">>;
  setCompressionToolResults: React.Dispatch<React.SetStateAction<boolean>>;
  setCompressionChatHistory: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceInputEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceMaxDurationSeconds: React.Dispatch<React.SetStateAction<number>>;
  setVoiceProvider: React.Dispatch<React.SetStateAction<"local" | "browser" | "openai" | "custom">>;
  setVoiceModelId: React.Dispatch<React.SetStateAction<string>>;
  setVoiceRealtime: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceEndpoint: React.Dispatch<React.SetStateAction<string>>;
  setVoiceConnectionId: React.Dispatch<React.SetStateAction<string>>;
  voiceInputEnabled: boolean;
  voiceMaxDurationSeconds: number;
  voiceProvider: "local" | "browser" | "openai" | "custom";
  voiceModelId: string;
  voiceRealtime: boolean;
  voiceEndpoint: string;
  voiceConnectionId: string;
};
export function createSessionPreferenceActions({
  setBrowserEnabled, workspaceTab, setWorkspaceTab, setBrowserRealtime, setBrowserFps,
  setBrowserDefaultViewport, setCompressionEnabled, setCompressionMode, setCompressionToolResults,
  setCompressionChatHistory, setVoiceInputEnabled, setVoiceMaxDurationSeconds, setVoiceProvider,
  setVoiceModelId, setVoiceRealtime, setVoiceEndpoint, setVoiceConnectionId, voiceInputEnabled,
  voiceMaxDurationSeconds, voiceProvider, voiceModelId, voiceRealtime, voiceEndpoint, voiceConnectionId,
}: createSessionPreferenceActionsBindings) {

  function updateBrowserSettings(next: {
    browserEnabled?: boolean;
    browserRealtime?: boolean;
    browserFps?: number;
    browserViewportWidth?: number;
    browserViewportHeight?: number;
  }) {
    if (next.browserEnabled !== undefined) {
      setBrowserEnabled(next.browserEnabled);
      if (!next.browserEnabled && workspaceTab === "browser") {
        setWorkspaceTab("plan");
      }
    }
    if (next.browserRealtime !== undefined) setBrowserRealtime(next.browserRealtime);
    if (next.browserFps !== undefined) setBrowserFps(next.browserFps);
    if (next.browserViewportWidth !== undefined || next.browserViewportHeight !== undefined) {
      setBrowserDefaultViewport((current) => ({
        width: next.browserViewportWidth ?? current.width,
        height: next.browserViewportHeight ?? current.height,
      }));
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...next,
        ...(next.browserEnabled !== undefined
          ? { featureFlags: { browser: next.browserEnabled } }
          : {}),
      }),
    });
  }

  function updateCompressionSettings(next: {
    enabled?: boolean;
    mode?: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
    compressToolResults?: boolean;
    compressChatHistory?: boolean;
  }) {
    if (next.enabled !== undefined) setCompressionEnabled(next.enabled);
    if (next.mode !== undefined) setCompressionMode(next.mode);
    if (next.compressToolResults !== undefined) setCompressionToolResults(next.compressToolResults);
    if (next.compressChatHistory !== undefined) setCompressionChatHistory(next.compressChatHistory);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ compression: next }),
    });
  }

  function updateVoiceInputSettings(next: {
    enabled?: boolean;
    maxDurationSeconds?: number;
    provider?: "openai" | "local" | "custom" | "browser";
    modelId?: string;
    realtime?: boolean;
    endpoint?: string;
    connectionId?: string;
  }) {
    if (next.enabled !== undefined) setVoiceInputEnabled(next.enabled);
    if (next.maxDurationSeconds !== undefined) {
      setVoiceMaxDurationSeconds(Math.max(1, Math.min(3600, Math.round(next.maxDurationSeconds))));
    }
    if (next.provider !== undefined) setVoiceProvider(next.provider);
    if (next.modelId !== undefined) setVoiceModelId(next.modelId);
    if (next.realtime !== undefined) setVoiceRealtime(next.realtime);
    if (next.endpoint !== undefined) setVoiceEndpoint(next.endpoint);
    if (next.connectionId !== undefined) setVoiceConnectionId(next.connectionId);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        voiceInput: {
          enabled: next.enabled ?? voiceInputEnabled,
          maxDurationSeconds: next.maxDurationSeconds ?? voiceMaxDurationSeconds,
          provider: next.provider ?? voiceProvider,
          modelId: next.modelId ?? voiceModelId,
          realtime: next.realtime ?? voiceRealtime,
          endpoint: next.endpoint ?? voiceEndpoint,
          ...(next.connectionId ?? voiceConnectionId ? { connectionId: next.connectionId ?? voiceConnectionId } : {}),
        },
      }),
    });
  }

  async function saveVoiceApiKey(apiKey: string) {
    const response = await fetch("/api/voice/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: voiceProvider, endpoint: voiceEndpoint, apiKey }),
    });
    const body = await response.json().catch(() => ({})) as { connectionId?: string; error?: string };
    if (!response.ok || !body.connectionId) throw new Error(body.error || "Could not save voice API key.");
    updateVoiceInputSettings({ connectionId: body.connectionId });
  }
  return { updateBrowserSettings, updateCompressionSettings, updateVoiceInputSettings, saveVoiceApiKey };
}
