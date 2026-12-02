"use client";
import { CommandPalette } from "@/features/app-shell/shell-route-views";

type ShellCommandPaletteProps = {
  state: {
    commandPaletteOpen: boolean;
  };
  actions: {
    setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
    openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
    openSearchResult: (chatId: string, messageId?: string | undefined) => Promise<void>;
    setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
    setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setFocusedNoteId: React.Dispatch<React.SetStateAction<string | null>>;
    setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
    navigateChat: (id: string | null, replace?: boolean) => void;
    openProjectHome: (projectId: string) => void;
    loadMemories: () => Promise<void>;
    setSettingsOpen: (open: boolean) => void;
    refreshStatus: () => Promise<void>;
    toggleWorkspace: () => void;
    setModelMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    toggleDesktopSidebar: () => void;
    exportCurrentChat: () => void;
  };
};

export function ShellCommandPalette({ state, actions }: ShellCommandPaletteProps) {
  const {
    commandPaletteOpen,
  } = state;
  const {
    setCommandPaletteOpen, openDraft, openSearchResult, setWorkspaceOpen, setAccountView, setNotesOpen,
    setFocusedNoteId, setMobileNavOpen, navigateChat, openProjectHome, loadMemories, setSettingsOpen,
    refreshStatus, toggleWorkspace, setModelMenuOpen, toggleDesktopSidebar, exportCurrentChat,
  } = actions;
  return (
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        onOpenDraft={() => openDraft()}
        onOpenChat={(chatId, messageId) => {
          void openSearchResult(chatId, messageId);
        }}
        onOpenNotes={() => {
          setWorkspaceOpen(false);
          setAccountView(null);
      setNotesOpen(true);
          setFocusedNoteId(null);
          setMobileNavOpen(false);
          navigateChat("notes");
        }}
        onOpenProject={(projectId) => {
 openProjectHome(projectId);
 setCommandPaletteOpen(false);
 }}
 onOpenNote={(noteId) => {
          setWorkspaceOpen(false);
          setAccountView(null);
      setNotesOpen(true);
          setFocusedNoteId(null);
          setMobileNavOpen(false);
          window.setTimeout(() => setFocusedNoteId(noteId), 0);
          navigateChat("notes");
        }}
        onOpenMemories={() => {
          void loadMemories();
          setSettingsOpen(true);
        }}
        onOpenSettings={() => {
          void loadMemories();
          void refreshStatus();
          setSettingsOpen(true);
        }}
        onOpenWorkspace={() => {
          toggleWorkspace();
        }}
        onOpenModel={() => {
          setModelMenuOpen(true);
        }}
        onToggleSidebar={toggleDesktopSidebar}
        onExport={exportCurrentChat}
      />
  );
}
