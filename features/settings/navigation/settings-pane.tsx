"use client";

import { SETTINGS_TABS } from "@/features/settings/navigation/settings-navigation";
import type { LucideIcon } from "lucide-react";
import { Settings2, ShieldCheck, KeyRound, Puzzle, PlugZap, MessageSquare, RefreshCw, Users, Globe2, ExternalLink, Download, ArrowLeft } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Github as GithubLogo } from "@lobehub/icons";
import { DESKTOP_APP_DOWNLOAD_URL } from "@/features/devices/desktop-bridge";
import type { ReactNode } from "react";

export function scrollSettingsSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  if (target.tabIndex < 0) target.tabIndex = -1;
  target.focus({preventScroll: true});
}

export type SettingsPaneId =
  | "tab"
  | "browser-storage"
  | "credential-vault"
  | "passkeys"
  | "appearance"
  | "providers"
  | "versions"
  | "model-chains"
  | "memories"
  | "agent-settings"
  | "dictionary"
  | "application-logs"
  | "discord"
  | "attachments"
  | "subagent-model"
  | "compression"
  | "notifications"
  | "voice"
  | "browser"
  | "usage"
  | "remote-clients"
  | "users"
  | "archived"
  | "deleted"
  | "shared"
  | "server-variables"
  | "admin-tool-policy"
  | "updates";

export const SETTINGS_SECTION_TO_PANE: Partial<Record<string, Exclude<SettingsPaneId, "tab">>> = {
  "settings-passkeys": "passkeys",
  "settings-credential-vault": "credential-vault",
  "settings-appearance": "appearance",
  "settings-browser-storage": "browser-storage",
  "settings-providers": "providers",
  "settings-versions": "versions",
  "settings-model-chains": "model-chains",
  "settings-memories": "memories",
  "settings-agent-runtime": "agent-settings",
  "settings-dictionary": "dictionary",
  "settings-application-logs": "application-logs",
  "settings-discord": "discord",
  "settings-attachments": "attachments",
  "settings-subagent-model": "subagent-model",
  "settings-token-compression": "compression",
  "settings-notifications": "notifications",
  "settings-voice-input": "voice",
  "settings-browser": "browser",
  "settings-usage": "usage",
  "settings-remote-clients": "remote-clients",
  "settings-users": "users",
  "settings-admin-tool-policy": "admin-tool-policy",
  "settings-archived": "archived",
  "settings-deleted": "deleted",
  "settings-shared": "shared",
  "settings-server-variables": "server-variables",
};

export type SettingsCategory = (typeof SETTINGS_TABS)[number];

export function settingsCategoryIcon(value: string): LucideIcon {
  return value === "general" ? Settings2
    : value === "security" ? ShieldCheck
    : value === "models" ? KeyRound
    : value === "agent" ? Puzzle
    : value === "devices" ? PlugZap
    : value === "chats" ? MessageSquare
    : value === "updates" ? RefreshCw
    : Users;
}

export function settingsCategoryLabel(tab: SettingsCategory, isHostAdmin: boolean, updateAvailable: boolean) {
  return tab.value === "updates" && updateAvailable ? "Update Available"
    : tab.label;
}

export const SETTINGS_CATEGORY_DESCRIPTIONS: Record<string, string> = {
  general: "Appearance, input and notifications",
  security: "Passkeys and encrypted credentials",
  models: "Providers, usage and CLI versions",
  agent: "Runtime, delegation and memories",
  devices: "Remote clients and permissions",
  chats: "Archived, recently deleted and shared chats",
  admin: "Users, permissions and server configuration",
  updates: "Update channels, schedule and history",
};

export function SettingsExternalLinks() {
  return (
    <div id="settings-links" role="group" aria-label="Website, GitHub, and desktop download" className="grid grid-cols-2 gap-2 px-3 py-3">
                  <Button asChild variant="outline" className="h-11 w-full justify-between px-3">
                    <a href="https://metis.f1shy312.com" target="_blank" rel="noopener noreferrer">
                      <span className="flex items-center gap-2">
                        <Globe2 className="size-4" aria-hidden="true" />
                        Website
                      </span>
                      <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    </a>
                  </Button>
                  <Button asChild variant="outline" className="h-11 w-full justify-between px-3">
                    <a href="https://github.com/f1shyondrugs/metis-ai" target="_blank" rel="noopener noreferrer">
                      <span className="flex items-center gap-2">
                        <GithubLogo className="size-4" aria-hidden="true" />
                        GitHub
                      </span>
                      <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    </a>
                  </Button>
                  <Button asChild variant="outline" className="col-span-2 h-11 w-full justify-between px-3">
                    <a href={DESKTOP_APP_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
                      <span className="flex items-center gap-2">
                        <Download className="size-4" aria-hidden="true" /> Desktop app download
                      </span>
                      <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    </a>
                  </Button>
  </div>
  );
}

export function SettingsOverview({ title, children }: { title: string; children: ReactNode }) {
  return <div className="px-3 py-3 sm:px-6 sm:py-5" data-slot="settings-overview">
    <h2 className="mb-2 px-3 text-sm font-semibold">{title}</h2>
    <div className="divide-y divide-border/60">{children}</div>
  </div>;
}

export function SettingsFeaturePane({
  backLabel,
  title,
  description,
  slot,
  onBack,
  children,
}: {
  backLabel: string;
  title?: string;
  description?: string;
  slot: string;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 px-4 py-4 sm:px-8 sm:py-6" data-slot={slot}>
      <button
        type="button"
        className="inline-flex min-h-9 w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        onClick={onBack}
      >
        <ArrowLeft className="size-3.5" />
        Back to {backLabel}
      </button>
      {title ? (
      <div>
        <h3 tabIndex={-1} data-settings-heading className="text-sm font-medium outline-none">{title}</h3>
        {description ? <p className="mt-1 text-xs text-muted-foreground">{description}</p> : null}
      </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
