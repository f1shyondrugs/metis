"use client";
import { Fullscreen, LoaderCircle, Minimize2, Plus, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/utils";


type WorkspacePanelHeaderProps = {
  workspaceCommandTabs: ({ readonly id: "team"; readonly label: "Agent overview"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "canvas"; readonly label: "Canvas"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "plan"; readonly label: "Plans"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "notes"; readonly label: "Notes"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "memory"; readonly label: "Memory"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "files"; readonly label: "Files"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "terminal"; readonly label: "Terminal"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "browser"; readonly label: "Browser"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "desktops"; readonly label: "Desktops"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; } | { readonly id: "monitor"; readonly label: "Monitor"; readonly icon: React.ForwardRefExoticComponent<Omit<import("lucide-react").LucideProps, "ref"> & React.RefAttributes<SVGSVGElement>>; })[];
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  openWorkspaceTab: (tab: "canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes", toggle?: boolean) => void;
  activeWorkspace: import("@/server/db/store").WorkspaceItem | null;
  creatingWorkspace: boolean;
  incognito: boolean;
  loadingChatId: string | null;
  createWorkspaceFromComposer: (type: "canvas" | "plan") => Promise<void>;
  workspaceFullscreen: boolean;
  setWorkspaceFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
};

export function WorkspacePanelHeader({ workspaceCommandTabs, workspaceTab, openWorkspaceTab, activeWorkspace, creatingWorkspace, incognito, loadingChatId, createWorkspaceFromComposer, workspaceFullscreen, setWorkspaceFullscreen, setWorkspaceOpen }: WorkspacePanelHeaderProps) {
  return (
          <div className="flex shrink-0 items-center gap-1 border-b border-border/30 px-2 py-1.5">
            <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
              {workspaceCommandTabs.map(({ id: tab, label, icon: TabIcon }) => (
                <Button
                  key={tab}
                  type="button"
                  size="sm"
                  variant={workspaceTab === tab ? "secondary" : "ghost"}
                  onClick={() => openWorkspaceTab(tab, true)}
                  className={cn(
                    "h-8 min-w-8 shrink-0 rounded-md transition-[max-width,background-color,padding] duration-200 ease-out",
                    workspaceTab === tab ? "max-w-40 gap-1.5 px-2" : "w-8 max-w-8 gap-0 overflow-visible px-0",
                  )}
                  aria-label={label}
                >
                  <TabIcon className="size-4 shrink-0" aria-hidden="true" />
                  <span className={cn(
                    "overflow-hidden whitespace-nowrap text-xs transition-[max-width,opacity,transform] duration-300",
                    workspaceTab === tab
                      ? "max-w-[10rem] translate-x-0 opacity-100"
                      : "max-w-0 -translate-x-1 opacity-0",
                  )}>
                    {tab === "team" ? "Overview" : tab === "canvas" ? (activeWorkspace?.type === "canvas" ? activeWorkspace.name : "Canvas") : tab === "plan" ? (activeWorkspace?.type === "plan" ? activeWorkspace.name : "Plans") : label}
                  </span>
                </Button>
              ))}
            </div>
            {(workspaceTab === "canvas" || workspaceTab === "plan") && <Button
              type="button" size="icon-sm" variant="ghost" className="size-9 shrink-0"
              disabled={creatingWorkspace || incognito || loadingChatId !== null}
              aria-label={workspaceTab === "canvas" ? "Create canvas" : "Create plan"}
              title={workspaceTab === "canvas" ? "Create canvas" : "Create plan"}
              onClick={() => void createWorkspaceFromComposer(workspaceTab as "canvas" | "plan")}
            >{creatingWorkspace ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}</Button>}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="hidden size-8 shrink-0 md:inline-flex"
              aria-label={workspaceFullscreen ? "Exit workspace fullscreen" : "Open workspace fullscreen"}
              title={workspaceFullscreen ? "Exit workspace fullscreen" : "Open workspace fullscreen"}
              onClick={() => setWorkspaceFullscreen((current) => !current)}
            >
              {workspaceFullscreen ? <Minimize2 className="size-4" /> : <Fullscreen className="size-4" />}
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="size-8 shrink-0"
              aria-label="Close workspace"
              title="Close workspace"
              onClick={() => {
                setWorkspaceFullscreen(false);
                setWorkspaceOpen(false);
              }}
            >
              <X className="size-4" />
            </Button>
          </div>
  );
}
