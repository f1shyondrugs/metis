"use client";

import { useState } from "react";
import { desktopBridge } from "@/features/devices/desktop-bridge";
import { Button } from "@/shared/ui/button";

/** The Discord settings are part of the desktop app, so they work with every Metis server. */
export function DiscordSettings() {
  const [error, setError] = useState("");
  const open = () => {
    setError("");
    void desktopBridge()?.openDiscordSettings?.().catch(() => setError("Could not open the Discord settings."));
  };
  return (
    <div className="flex max-w-xl flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">These settings are part of the desktop app and apply to this device. You also find them in the tray menu.</p>
      <Button type="button" variant="secondary" onClick={open}>Open Discord settings</Button>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
