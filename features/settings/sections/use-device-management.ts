"use client";

import { useState, useRef, useCallback } from "react";
import type { RemoteClient, DesktopPermissionStatus } from "@/features/settings/sections/remote-permissions-editor";
import { toast } from "sonner";

export function useDeviceManagement() {
  const [remoteClients, setRemoteClients] = useState<RemoteClient[]>([]);
  const [desktopStatusById, setDesktopStatusById] = useState<Record<string, DesktopPermissionStatus>>({});
  const [desktopStatusBusyId, setDesktopStatusBusyId] = useState("");
  const desktopStatusChecked = useRef<Set<string>>(new Set());
  const [remoteGlobalAllowlistDraft, setRemoteGlobalAllowlistDraft] = useState("");
  const [remoteGlobalAllowlistBusy, setRemoteGlobalAllowlistBusy] = useState(false);
  const [remoteGlobalAllowlistLoaded, setRemoteGlobalAllowlistLoaded] = useState(false);
  const [remoteGlobalAllowlistError, setRemoteGlobalAllowlistError] = useState("");
  const [remoteCommand, setRemoteCommand] = useState("");
  const [remotePairToken, setRemotePairToken] = useState("");
  const [remoteServerUrl, setRemoteServerUrl] = useState("");
  const [remoteInstallerUrls, setRemoteInstallerUrls] = useState<Array<{ label: string; url: string }>>([]);
  const [remoteCommands, setRemoteCommands] = useState<{ linux: string; windows: string; macos: string } | null>(null);
  const [remotePlatform, setRemotePlatform] = useState<"linux" | "windows" | "macos">("linux");
  const [remotePermissionMode, setRemotePermissionMode] = useState<"user" | "admin">("user");
  const [remotePairStep, setRemotePairStep] = useState<"idle" | "os" | "install" | "finish">("idle");
  const [remotePairExistingIds, setRemotePairExistingIds] = useState<string[]>([]);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteClientDeleteTarget, setRemoteClientDeleteTarget] = useState<RemoteClient | null>(null);
  const loadRemoteClients = useCallback(async () => {
    try {
      const response = await fetch("/api/remote-clients", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to load remote clients");
      const data = (await response.json()) as { clients?: RemoteClient[] };
      setRemoteClients(data.clients || []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load remote clients");
    }
  }, []);

  const checkDesktopPermissions = useCallback(async (client: RemoteClient, prompt = false) => {
    if (client.status !== "online" || !client.capabilities?.includes("desktop_gui")) return;
    setDesktopStatusBusyId(client.id);
    try {
      const response = await fetch(`/api/remote-clients/${encodeURIComponent(client.id)}/desktop-permissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      const data = (await response.json()) as { status?: DesktopPermissionStatus; error?: string };
      if (!response.ok || !data.status) throw new Error(data.error || "Desktop permission check failed");
      setDesktopStatusById((current) => ({ ...current, [client.id]: data.status as DesktopPermissionStatus }));
      desktopStatusChecked.current.add(client.id);
      if (prompt) toast.success(data.status.available ? `Desktop control is ready on ${client.name}` : `Permission prompt sent to ${client.name}`);
    } catch (error) {
      desktopStatusChecked.current.delete(client.id);
      toast.error(error instanceof Error ? error.message : "Desktop permission check failed");
    } finally {
      setDesktopStatusBusyId("");
    }
  }, []);

  const loadGlobalRemoteAllowlist = useCallback(async () => {
    setRemoteGlobalAllowlistLoaded(false);
    setRemoteGlobalAllowlistError("");
    try {
      const response = await fetch("/api/remote-clients/allowlist", { cache: "no-store" });
      const data = (await response.json()) as { allowlist?: string[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load global allowlist");
      setRemoteGlobalAllowlistDraft((data.allowlist || []).join("\n"));
      setRemoteGlobalAllowlistLoaded(true);
    } catch (error) {
      setRemoteGlobalAllowlistError(error instanceof Error ? error.message : "Could not load global allowlist");
    }
  }, []);

  const saveGlobalRemoteAllowlist = useCallback(async () => {
    setRemoteGlobalAllowlistBusy(true);
    setRemoteGlobalAllowlistError("");
    try {
      const response = await fetch("/api/remote-clients/allowlist", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowlist: remoteGlobalAllowlistDraft.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) }),
      });
      const data = (await response.json()) as { allowlist?: string[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save global allowlist");
      setRemoteGlobalAllowlistDraft((data.allowlist || []).join("\n"));
      toast.success("Global command allowlist saved");
    } catch (error) {
      setRemoteGlobalAllowlistError(error instanceof Error ? error.message : "Could not save global allowlist");
    } finally {
      setRemoteGlobalAllowlistBusy(false);
    }
  }, [remoteGlobalAllowlistDraft]);

  const createRemoteEnrollment = useCallback(async (platform = remotePlatform) => {
    setRemoteBusy(true);
    setRemotePlatform(platform);
    setRemotePairExistingIds(remoteClients.map((client) => client.id));
    try {
      const response = await fetch("/api/remote-clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ os: platform, permissionMode: remotePermissionMode }),
      });
      const data = (await response.json()) as { command?: string; commands?: { linux?: string; windows?: string; macos?: string }; token?: string; serverUrl?: string; installerUrl?: string; installerUrls?: Array<{ label: string; url: string }>; error?: string };
      if (!response.ok || !data.command) throw new Error(data.error || "Failed to create enrollment command");
      setRemoteCommand(data.command);
      setRemotePairToken(data.token || "");
      setRemoteServerUrl(data.serverUrl || "");
      setRemoteInstallerUrls(data.installerUrls || (platform === "windows" && data.installerUrl ? [{ label: "Windows installer", url: data.installerUrl }] : []));
      setRemoteCommands({
        linux: data.commands?.linux || data.command,
        windows: data.commands?.windows || "",
        macos: data.commands?.macos || "",
      });
      setRemotePairStep("install");
      if (platform !== "windows" && !data.installerUrls?.length) {
        await navigator.clipboard?.writeText(data.command);
        toast.success("Enrollment command copied");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to create enrollment command");
    } finally {
      setRemoteBusy(false);
    }
  }, [remoteClients, remotePermissionMode, remotePlatform]);

  const copyRemoteCommand = useCallback(async () => {
    const command = remoteCommands?.[remotePlatform] || remoteCommand;
    try {
      await navigator.clipboard.writeText(command);
      toast.success("Install command copied");
    } catch {
      toast.error("Could not copy install command");
    }
  }, [remoteCommand, remoteCommands, remotePlatform]);

  const testRemoteConnection = useCallback(async (client: RemoteClient) => {
    const response = await fetch(`/api/remote-clients/${encodeURIComponent(client.id)}/test`, { method: "POST" });
    const data = (await response.json()) as { info?: { hostname?: string; os?: string; uptime?: number }; error?: string };
    if (!response.ok) {
      toast.error(data.error || "Connection test failed");
      return;
    }
    toast.success(`${data.info?.hostname || client.name} is connected`);
    await loadRemoteClients();
  }, [loadRemoteClients]);

  const updateRemotePolicy = useCallback(async (client: RemoteClient, policy: RemoteClient["policy"]) => {
    const response = await fetch(`/api/remote-clients/${encodeURIComponent(client.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ policy }),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || "Failed to update policy");
    }
    await loadRemoteClients();
  }, [loadRemoteClients]);

  const renameRemoteClient = useCallback(async (client: RemoteClient, name: string) => {
    const nextName = name.trim();
    if (!nextName || nextName === client.name) return;
    const response = await fetch(`/api/remote-clients/${encodeURIComponent(client.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: nextName }),
    });
    if (!response.ok) toast.error("Failed to rename remote client");
    else await loadRemoteClients();
  }, [loadRemoteClients]);

  const revokeRemoteClient = useCallback(async (client: RemoteClient) => {
    const response = await fetch(`/api/remote-clients/${encodeURIComponent(client.id)}`, { method: "DELETE" });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      toast.error(data.error || "Failed to revoke client");
      return;
    }
    toast.success("Remote client removed");
    await loadRemoteClients();
  }, [loadRemoteClients]);
  return {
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
  };
}
