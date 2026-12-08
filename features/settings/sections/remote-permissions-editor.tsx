"use client";

import type { RemotePermission } from "@/server/devices/remote-clients";
import { useState } from "react";
import { toast } from "sonner";
import { Popover, PopoverTrigger, PopoverContent } from "@/shared/ui/popover";
import { Button } from "@/shared/ui/button";
import { ChevronDown, ShieldCheck } from "lucide-react";
import { cn } from "@/shared/ui/utils";
import { Textarea } from "@/shared/ui/textarea";

export type RemoteClient = {
  id: string;
  name: string;
  status: "online" | "offline" | "revoked";
  os?: string;
  version?: string;
  architecture?: string;
  hostname?: string;
  lastSeenAt?: string;
  policy: { mode: "restricted" | "approval_required" | "full_access"; allowlist: string[]; permissions: RemotePermission[] };
  permissionMode: "user" | "admin";
  capabilities?: string[];
};

export type DesktopPermissionStatus = {
  available: boolean;
  accessibility?: boolean;
  screenRecording?: boolean;
  monitors?: number;
  backend?: string;
  reason?: string;
};

export const REMOTE_PERMISSION_OPTIONS: Array<{ value: RemotePermission; label: string }> = [
  { value: "get_info", label: "Device information" },
  { value: "list_directory", label: "List folders" },
  { value: "read_file", label: "Read files" },
  { value: "write_file", label: "Create files" },
  { value: "edit_file", label: "Edit files" },
  { value: "delete_file", label: "Delete files" },
  { value: "execute_command", label: "Run allowlisted commands" },
  { value: "terminal", label: "Interactive terminal" },
];

export function RemotePermissionsEditor({
  client,
  onSave,
  desktopStatus,
  desktopBusy,
  onCheckDesktop,
}: {
  client: RemoteClient;
  onSave: (client: RemoteClient, policy: RemoteClient["policy"]) => Promise<void>;
  desktopStatus?: DesktopPermissionStatus;
  desktopBusy?: boolean;
  onCheckDesktop?: (prompt?: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [permissions, setPermissions] = useState<RemotePermission[]>(client.policy.permissions);
  const [fullAccess, setFullAccess] = useState(client.policy.mode === "full_access");
  const [allowlistDraft, setAllowlistDraft] = useState(client.policy.allowlist.join("\n"));
  const [saving, setSaving] = useState(false);
  const supportsComputerUse = client.capabilities?.includes("desktop_gui");
  const fullAccessPermissions: RemotePermission[] = [
    ...REMOTE_PERMISSION_OPTIONS.map(({ value }) => value),
    ...(supportsComputerUse ? ["computer_use" as const] : []),
  ];

  const save = async () => {
    setSaving(true);
    try {
      await onSave(client, {
        ...client.policy,
        mode: fullAccess ? "full_access" : client.policy.mode === "restricted" ? "restricted" : "approval_required",
        permissions: fullAccess ? fullAccessPermissions : permissions,
        allowlist: allowlistDraft.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      });
      setOpen(false);
      toast.success(`Permissions saved for ${client.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save permissions");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={(next) => {
      if (next) {
        setPermissions(client.policy.permissions);
        setFullAccess(client.policy.mode === "full_access");
        setAllowlistDraft(client.policy.allowlist.join("\n"));
      }
      setOpen(next);
    }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={`Permissions for ${client.name}`}>
          Permissions <ChevronDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] space-y-3 p-3">
        <div>
          <p className="text-sm font-medium">Device permissions</p>
          <p className="text-xs text-muted-foreground">Choose what Metis can do on this device.</p>
        </div>
        <div className="grid gap-1">
          <label className="flex min-h-9 items-center gap-2 rounded-md px-1 text-xs font-medium hover:bg-accent">
            <input
              type="checkbox"
              checked={fullAccess}
              onChange={(event) => setFullAccess(event.target.checked)}
              className="size-4 accent-primary"
            />
            <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>Full Access</span>
          </label>
          {REMOTE_PERMISSION_OPTIONS.map(({ value, label }) => (
            <label key={value} className={cn("flex min-h-8 items-center gap-2 rounded-md px-1 text-xs", fullAccess ? "cursor-not-allowed text-muted-foreground opacity-50" : "hover:bg-accent")}>
              <input
                type="checkbox"
                checked={value === "terminal" && client.permissionMode === "user" ? false : fullAccess || permissions.includes(value)}
                disabled={fullAccess || (value === "terminal" && client.permissionMode === "user")}
                onChange={(event) => setPermissions((current) => event.target.checked
                  ? [...current, value]
                  : current.filter((item) => item !== value))}
                className="size-4 accent-primary"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <label className="flex min-h-10 items-center gap-2 border-t pt-2 text-xs">
          <input
            type="checkbox"
            role="switch"
            aria-checked={supportsComputerUse && (fullAccess || permissions.includes("computer_use"))}
            checked={supportsComputerUse && (fullAccess || permissions.includes("computer_use"))}
            disabled={!supportsComputerUse || fullAccess}
            onChange={(event) => setPermissions((current) => event.target.checked
              ? [...current, "computer_use"]
              : current.filter((item) => item !== "computer_use"))}
            className="size-4 accent-primary"
          />
          <span><span className="font-medium">Computer Use</span><span className="block text-muted-foreground">Screen and input on supported Windows, macOS, X11 and Hyprland desktops. Available actions depend on the client and its local permissions.</span></span>
        </label>
        {supportsComputerUse ? (
          <div className="space-y-2 rounded-md border border-border/70 p-2">
            <p className="text-xs font-medium">OS permission check</p>
            {desktopStatus ? (
              <ul className="space-y-1 text-xs">
                {typeof desktopStatus.screenRecording === "boolean" ? <li>Screen Recording: {desktopStatus.screenRecording ? "on" : "off"}</li> : null}
                {typeof desktopStatus.accessibility === "boolean" ? <li>Accessibility: {desktopStatus.accessibility ? "on" : "off"}</li> : null}
                {typeof desktopStatus.monitors === "number" ? <li>Displays: {desktopStatus.monitors}</li> : null}
                {desktopStatus.backend ? <li>Backend: {desktopStatus.backend}</li> : null}
                <li>Desktop control: {desktopStatus.available ? "ready" : "blocked"}</li>
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">{client.status === "online" ? "Checking this device…" : "Device must be online to check OS permissions."}</p>
            )}
            {desktopStatus?.reason ? <p className="text-xs text-muted-foreground">{desktopStatus.reason}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" disabled={desktopBusy || client.status !== "online"} onClick={() => void onCheckDesktop?.(false)}>Check now</Button>
              {String(client.os || "").toLowerCase().includes("mac") ? (
                <Button type="button" size="sm" variant="outline" disabled={desktopBusy || client.status !== "online"} onClick={() => void onCheckDesktop?.(true)}>Grant on Mac</Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {client.permissionMode === "user" ? <p className="text-xs text-muted-foreground">Interactive terminal requires admin pairing.</p> : null}
        <div className={cn("space-y-1", fullAccess && "opacity-50")}>
          <label htmlFor={`allowlist-${client.id}`} className="text-xs font-medium">Device command allowlist</label>
          <Textarea
            id={`allowlist-${client.id}`}
            value={allowlistDraft}
            onChange={(event) => setAllowlistDraft(event.target.value)}
            disabled={fullAccess}
            placeholder={"One exact command per line\ne.g. whoami"}
            rows={3}
            className="font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">Global commands also apply. Commands require the permission above.</p>
        </div>
        <Button type="button" size="sm" className="w-full" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save permissions"}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
