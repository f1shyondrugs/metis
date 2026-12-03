import type { ComponentProps } from "react";
import { ShellChatHeader } from "../features/app-shell/shell-chat-header";

type HeaderProps = ComponentProps<typeof ShellChatHeader>;
const noop = () => {};

export function PrimaryHeader({
  section,
  onOpenNav = noop,
  onToggleSidebar = noop,
}: {
  section: "notes" | "automations" | "project";
  onOpenNav?: () => void;
  onToggleSidebar?: () => void;
}) {
  const actions: HeaderProps["actions"] = {
    setMobileNavOpen: onOpenNav,
    toggleDesktopSidebar: onToggleSidebar,
    setMobileModelMenuOpen: noop,
    setModelSearch: noop,
    setModelSearchOpen: noop,
    setModelProviderFilter: noop,
    renderModelDropdownContent: () => <></>,
    setWorkspaceTab: noop,
    setWorkspaceMounted: noop,
    setWorkspaceOpen: noop,
    openShareDialog: async () => {},
    toggleIncognito: async () => {},
    toggleWorkspace: noop,
  };
  const state: HeaderProps["state"] = {
    desktopSidebarOpen: true,
    notesOpen: section === "notes",
    automationsOpen: section === "automations",
    projectHomeId: section === "project" ? "fixture-project" : null,
    isAgentChat: false,
    modelsLoaded: false,
    projectModelLock: undefined,
    selectedModelLabel: "",
    selectedModel: {
      id: "", displayName: "", providerId: "", providerName: undefined,
      connectionId: undefined, connectionLabel: undefined, contextWindow: undefined,
    },
    mobileModelMenuOpen: false,
    modelId: "",
    sidebarProjects: [{
      id: "fixture-project",
      name: "A very long project name that should truncate rather than push navigation controls out of the header",
    }],
    activeChatId: null,
    activeProjectId: null,
    chatTitle: "",
    isDraft: true,
    isEmpty: true,
    activeChatIncognito: false,
    shareBusy: false,
    incognito: false,
    workspaceOpen: false,
  };
  return <ShellChatHeader actions={actions} state={state} />;
}
