"use client";
import { clientConfig } from "@/shared/contracts/client-config";
import { type RuntimeMode } from "@/shared/contracts/runtime-mode";


export type ConfiguredModelProvider = {
  id: string;
  providerKey: string;
  label: string;
  enabled: boolean;
  localClaudeCli?: true;
};

export const MODE_STORAGE_KEY = `${clientConfig.storagePrefix}_mode`;

export const RUNTIME_MODE_STORAGE_KEY = "metis.runtimeMode";

export const RUNTIME_MODE_OPTIONS: Array<{ value: RuntimeMode; label: string }> = [
  { value: "approval-required", label: "Approval required" },
  { value: "auto-accept-edits", label: "Auto-accept edits" },
  { value: "auto", label: "Auto" },
  { value: "full-access", label: "Full access" },
];
