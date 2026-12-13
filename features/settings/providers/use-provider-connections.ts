"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import type { ProviderDefinition, ProviderConnection, OAuthFlow } from "@/shared/contracts/provider-connections";
import { newProviderConnectionIdentity } from "@/features/settings/providers/provider-connection-draft";
import { preferredAuthType, providerConnectionDraft } from "@/features/settings/providers/provider-connection-types";
import { createLocalClaude } from "./claude-cli-launch";
import { cancelOAuthRequest, submitOAuthInput } from "./oauth-client";
import { toast } from "sonner";
import type { Dispatch, SetStateAction } from "react";
import type { SettingsPaneId } from "../navigation/settings-pane";
export function useProviderConnections({ onSettingsTabChange, setSettingsPane, onModelsChanged, onRefreshUsage }: {
  onSettingsTabChange: (tab: string) => void;
  setSettingsPane: Dispatch<SetStateAction<SettingsPaneId>>;
  onModelsChanged?: () => void;
  onRefreshUsage: () => Promise<void>;
}) {
  const [providerDefinitions, setProviderDefinitions] = useState<ProviderDefinition[]>([]);
  const [providerConnections, setProviderConnections] = useState<ProviderConnection[]>([]);
  const [claudeCliEnrollment, setClaudeCliEnrollment] = useState<{available: boolean; reason?: string}>();
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [providersError, setProvidersError] = useState("");
  const [providerAdding, setProviderAdding] = useState(false);
  const providerLoadVersionRef = useRef(0);
  const providerConnectionsRef = useRef<ProviderConnection[]>([]);
  const [providerDraft, setProviderDraft] = useState({
    id: "",
    providerKey: "openai",
    slug: "",
    label: "OpenAI",
    authType: "api_key",
    baseUrl: "",
    secret: "",
    project: "",
    location: "",
  });
  const checkLock = useRef(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [providerBusy, setProviderBusy] = useState(false);
  const [oauthFlow, setOauthFlow] = useState<OAuthFlow | null>(null);
  const [oauthCode, setOauthCode] = useState("");
  const [oauthSubmitting, setOauthSubmitting] = useState(false);
  // The sign-in that is still running on the server. Leaving the screen must release its callback port.
  const activeOAuthFlowRef = useRef<string | null>(null);
  useEffect(() => () => {
    const id = activeOAuthFlowRef.current;
    if (id) void cancelOAuthRequest(id);
  }, []);

  const loadProviders = useCallback(async () => {
    const loadVersion = ++providerLoadVersionRef.current;
    setProvidersLoaded(false);
    setClaudeCliEnrollment(undefined);
    setProvidersError("");
    try {
      const res = await fetch("/api/providers", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load providers");
      const data = (await res.json()) as {
        claudeCliEnrollment?: { available: boolean; reason?: string };
        providers?: ProviderDefinition[];
        connections?: ProviderConnection[];
      };
      if (loadVersion !== providerLoadVersionRef.current) return;
      setClaudeCliEnrollment(data.claudeCliEnrollment);
      setProviderDefinitions(data.providers || []);
      providerConnectionsRef.current = data.connections || [];
      setProviderConnections(providerConnectionsRef.current);
      const first = data.providers?.[0];
      if (first) {
        setProviderDraft((current) => {
          if (current.id) return current;
          if (data.providers?.some((provider) => provider.key === current.providerKey)) {
            return current.slug ? current : {
              ...current,
              ...newProviderConnectionIdentity(current.providerKey, providerConnectionsRef.current),
            };
          }
          return {
            ...current,
            providerKey: first.key,
            ...newProviderConnectionIdentity(first.key, providerConnectionsRef.current),
            label: first.name,
            authType: preferredAuthType(first),
            baseUrl: first.defaultBaseUrl || "",
          };
        });
      }
    } catch (error) {
      if (loadVersion === providerLoadVersionRef.current) {
        const message = error instanceof Error ? error.message : "Failed to load providers";
        setProvidersError(message);
        toast.error(message);
      }
    } finally {
      if (loadVersion === providerLoadVersionRef.current) setProvidersLoaded(true);
    }
  }, []);

  function resetProviderDraft() {
    setProviderAdding(true);
    setProviderDraft((current) => {
      const definition = providerDefinitions.find((provider) => provider.key === current.providerKey);
      const authType = definition ? preferredAuthType(definition) : current.authType;
      return {
        ...current,
        ...newProviderConnectionIdentity(current.providerKey, providerConnectionsRef.current),
        label: definition?.name || current.providerKey,
        authType,
        baseUrl: authType === "vertex_adc" ? "" : definition?.defaultBaseUrl || "",
        secret: "",
        project: "",
        location: "",
      };
    });
  }

  function selectProvider(providerKey: string, method?: "local" | "oauth") {
    const definition = providerDefinitions.find((provider) => provider.key === providerKey);
    setProviderDraft((current) => method && !current.id && current.providerKey === providerKey
      ? { ...current, authType: method, secret: "" }
      : ({
      ...current,
      providerKey,
      authType: method ?? (definition ? preferredAuthType(definition) : "api_key"),
      baseUrl: definition?.defaultBaseUrl || "",
      ...(current.id ? {} : newProviderConnectionIdentity(providerKey, providerConnectionsRef.current)),
      label: current.id ? current.label : definition?.name || providerKey,
      secret: "",
      project: "",
      location: "",
    }));
  }

  function editProviderConnection(connection: ProviderConnection) {
    setProviderAdding(false);
    setProviderDraft(providerConnectionDraft(connection));
    onSettingsTabChange("models");
    setSettingsPane("providers");
  }

  async function createClaudeCliConnection(signal: AbortSignal) {
    return createLocalClaude(providerDraft, providersLoaded && claudeCliEnrollment?.available === true,
      signal, reason => setClaudeCliEnrollment({ available: false, reason }));
  }

  function selectCreatedClaudeCli(connection: ProviderConnection) {
    setProviderConnections(current => [...current.filter(item => item.id !== connection.id), connection]);
    editProviderConnection(connection);
    void loadProviders();
    onModelsChanged?.();
  }

  async function saveProviderConnection() {
    if (!providerDraft.id && providerDraft.providerKey === "claude-code" && providerDraft.authType === "local") return;
    if (providerBusy) return;
    setProviderBusy(true);
    try {
      const editableConfig =
        providerDraft.authType === "vertex_adc" ||
        (providerDraft.providerKey === "antigravity" && providerDraft.authType === "oauth")
          ? {
              ...(providerDraft.project.trim() ? { project: providerDraft.project.trim() } : {}),
              ...(providerDraft.authType === "vertex_adc" && providerDraft.location.trim()
                ? { location: providerDraft.location.trim() }
                : {}),
            }
          : undefined;
      const body: Record<string, unknown> = providerDraft.id
        ? {
            label: providerDraft.label.trim(),
            ...(providerDraft.authType !== "oauth" ? { baseUrl: providerDraft.baseUrl.trim() } : {}),
            ...(providerDraft.secret ? { secret: providerDraft.secret } : {}),
            ...(editableConfig ? { config: editableConfig } : {}),
          }
        : {
            providerKey: providerDraft.providerKey,
            slug: providerDraft.slug.trim(),
            label: providerDraft.label.trim(),
            authType: providerDraft.authType,
            ...(providerDraft.baseUrl.trim() ? { baseUrl: providerDraft.baseUrl.trim() } : {}),
            ...(providerDraft.secret ? { secret: providerDraft.secret } : {}),
            ...(editableConfig ? { config: editableConfig } : {}),
          };
      const res = await fetch(
        providerDraft.id ? `/api/providers/${encodeURIComponent(providerDraft.id)}` : "/api/providers",
        {
          method: providerDraft.id ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        connection?: ProviderConnection;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to save provider connection");
      await loadProviders();
      onModelsChanged?.();
      if (data.connection) editProviderConnection(data.connection);
      toast.success("Provider connection saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save provider connection");
    } finally {
      setProviderBusy(false);
    }
  }

  async function connectProviderOAuth() {
    if (providerBusy) return;
    setProviderBusy(true);
    setOauthFlow(null);
    setOauthCode("");
    let openedAuthUrl = false;
    try {
      const res = await fetch("/api/providers/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: providerDraft.id,
          providerKey: providerDraft.providerKey,
          slug: providerDraft.slug.trim(),
          label: providerDraft.label.trim(),
          ...(providerDraft.providerKey === "antigravity" && providerDraft.project.trim()
            ? { config: { project: providerDraft.project.trim() } }
            : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        flow?: OAuthFlow;
        error?: string;
      };
      if (!res.ok || !data.flow) throw new Error(data.error || "Failed to start OAuth login");
      setOauthFlow(data.flow);
      activeOAuthFlowRef.current = data.flow.id;

      for (let attempt = 0; attempt < 600; attempt += 1) {
        const statusRes = await fetch(
          `/api/providers/oauth/status?flowId=${encodeURIComponent(data.flow.id)}`,
          { cache: "no-store" },
        );
        const statusData = (await statusRes.json().catch(() => ({}))) as {
          flow?: OAuthFlow;
          error?: string;
        };
        if (!statusRes.ok || !statusData.flow) {
          throw new Error(statusData.error || "Failed to read OAuth status");
        }
        const nextFlow = statusData.flow;
        setOauthFlow(nextFlow);
        if (nextFlow.authUrl && !openedAuthUrl) {
          openedAuthUrl = true;
          const popup = window.open(nextFlow.authUrl, "_blank", "noopener,noreferrer");
          if (!popup) toast.info("Open the OAuth link shown below to continue.");
        }
        if (["completed", "error", "cancelled"].includes(nextFlow.status)) {
          activeOAuthFlowRef.current = null;
          await loadProviders();
          onModelsChanged?.();
          if (nextFlow.status === "completed") {
            const connection = providerConnectionsRef.current.find(item => item.id === nextFlow.connectionId);
            if (connection) editProviderConnection(connection);
            toast.success("OAuth connection completed");
          } else if (nextFlow.status === "error" && nextFlow.error) {
            toast.error(nextFlow.error);
          }
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
      }
      throw new Error("OAuth login timed out.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "OAuth login failed");
    } finally {
      // A polling failure must not leave the server waiting (and holding its callback port) for minutes.
      const stillRunning = activeOAuthFlowRef.current;
      activeOAuthFlowRef.current = null;
      if (stillRunning) void cancelOAuthRequest(stillRunning);
      setProviderBusy(false);
    }
  }

  async function submitOAuthCode() {
    if (!oauthFlow || !oauthCode.trim() || oauthSubmitting) return;
    setOauthSubmitting(true);
    try {
      const result = await submitOAuthInput(oauthFlow.id, oauthCode);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setOauthCode("");
      toast.success("Sign-in address submitted");
    } finally {
      setOauthSubmitting(false);
    }
  }

  async function cancelProviderOAuth() {
    const flow = oauthFlow;
    if (!flow) return;
    setOauthFlow({ ...flow, status: "cancelled", manualInputRequired: false });
    setOauthCode("");
    await cancelOAuthRequest(flow.id);
  }

  async function toggleProviderConnection(connection: ProviderConnection) {
    const res = await fetch(`/api/providers/${encodeURIComponent(connection.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !connection.enabled }),
    });
    if (!res.ok) {
      toast.error("Failed to update provider connection");
      return;
    }
    await loadProviders();
    onModelsChanged?.();
  }

  async function testProviderConnection(connection: ProviderConnection) {
    if (checkLock.current) return;
    checkLock.current = true;
    setCheckingId(connection.id);
    const cli = connection.providerKey === "claude-code" && connection.authType === "local";
    try {
      const res = await fetch(`/api/providers/${encodeURIComponent(connection.id)}/test`, { method: "POST" });
      const data = await res.json() as { detail?: string; error?: string };
      if (res.ok) toast.success(data.detail || (cli ? "Claude sign-in verified" : "Provider connection is ready"));
      else toast.error(cli ? "Could not verify Claude sign-in and load its model list." : data.error || "Provider connection failed");
      await loadProviders();
      onModelsChanged?.();
    } catch {
      toast.error("Could not complete the connection check. Please try again.");
    } finally {
      checkLock.current = false;
      setCheckingId(null);
    }
  }

  async function discoverProviderModels(connection: ProviderConnection) {
    const res = await fetch(`/api/providers/${encodeURIComponent(connection.id)}/discover`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { models?: unknown[]; error?: string };
    if (!res.ok) {
      toast.error(data.error || "Model discovery failed");
      return;
    }
    toast.success(`${data.models?.length || 0} models discovered`);
    await loadProviders();
    onModelsChanged?.();
  }

  async function deleteProviderConnection(connection: ProviderConnection) {
    const res = await fetch(`/api/providers/${encodeURIComponent(connection.id)}`, { method: "DELETE" });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast.error(data.error || "Failed to delete provider connection");
      return;
    }

    // Remove it from the visible settings state immediately. A slower, older
    // providers request must not be able to resurrect a connection that was
    // already deleted.
    providerLoadVersionRef.current += 1;
    providerConnectionsRef.current = providerConnectionsRef.current.filter((item) => item.id !== connection.id);
    setProviderConnections(providerConnectionsRef.current);
    if (providerDraft.id === connection.id) {
      const definition = providerDefinitions.find((provider) => provider.key === connection.providerKey);
      setProviderDraft((current) => ({
        ...current,
        ...newProviderConnectionIdentity(connection.providerKey, providerConnectionsRef.current),
        label: definition?.name || connection.providerKey,
        authType: definition ? preferredAuthType(definition) : current.authType,
        baseUrl: definition?.defaultBaseUrl || "",
        secret: "",
        project: "",
        location: "",
      }));
    }
    onModelsChanged?.();
    void onRefreshUsage();
    await loadProviders();
    toast.success("Provider connection deleted");
  }

  const selectedProviderConnection = providerConnections.find(connection => connection.id === providerDraft.id);
  const selectedProviderDefinition = providerDefinitions.find(provider => provider.key === providerDraft.providerKey);
  const selectableProviders = providerDefinitions;
  const sortedProviderConnections = [...providerConnections].sort((a, b) => {
    const aName = providerDefinitions.find((provider) => provider.key === a.providerKey)?.name || a.providerKey;
    const bName = providerDefinitions.find((provider) => provider.key === b.providerKey)?.name || b.providerKey;
    return `${aName} ${a.label}`.localeCompare(`${bName} ${b.label}`);
  });
  return {
    claudeCliEnrollment, createClaudeCliConnection, selectCreatedClaudeCli,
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
    testProviderConnection, checkingId,
    selectProvider,
    selectableProviders,
    saveProviderConnection,
    connectProviderOAuth,
    setProviderAdding,
    oauthFlow,
    oauthCode,
    setOauthCode,
    submitOAuthCode,
    oauthSubmitting,
    cancelProviderOAuth,
    discoverProviderModels,
    deleteProviderConnection,
  };
}
