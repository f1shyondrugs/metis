"use client";
import { ProviderSetupDialog } from "@/features/app-shell/shell-route-views";

type ShellProviderSetupDialogProps = {
  providerSetupOpen: boolean;
  setProviderSetupOpen: React.Dispatch<React.SetStateAction<boolean>>;
  refreshStatus: () => Promise<void>;
  loadModels: () => Promise<void>;
  openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
};

export function ShellProviderSetupDialog({ providerSetupOpen, setProviderSetupOpen, refreshStatus, loadModels, openDraft, textareaRef }: ShellProviderSetupDialogProps) {
  return (
      <ProviderSetupDialog
        open={providerSetupOpen}
        onOpenChange={setProviderSetupOpen}
        onConnected={() => {
          setProviderSetupOpen(false);
          void refreshStatus();
          void loadModels();
        }}
        onSkip={() => {
          setProviderSetupOpen(false);
        }}
        onStartChat={() => {
          setProviderSetupOpen(false);
          openDraft();
          window.requestAnimationFrame(() => textareaRef.current?.focus());
        }}
      />
  );
}
