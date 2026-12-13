"use client";
import { clientConfig } from "@/shared/contracts/client-config";


export type StatusPayload = {
  authenticated: boolean;
  userId?: string;
  username?: string;
  draftOwnerId?: string;
  isHostAdmin?: boolean;
  agentCwd?: string;
  cursorSdkConfigured: boolean;
  setup?: { needed: boolean; hasUsers: boolean; setupComplete?: boolean };
  mcp: { ok: boolean; url: string; detail: string };
  providers?: Array<{
    id: string;
    providerKey: string;
    label: string;
    enabled: boolean;
    hasSecret: boolean;
    lastCheckedAt?: string;
    lastError?: string;
  }>;
};

export const SOUND_CUES_STORAGE_KEY = `${clientConfig.storagePrefix}_sound_cues_enabled`;
