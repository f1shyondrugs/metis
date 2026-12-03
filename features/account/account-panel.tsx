"use client";
import type { ReactNode } from "react";
import { ArrowLeft, Menu } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { ProfilePanel } from "@/features/account/profile-panel";
import { UsageDashboard } from "@/features/account/usage-dashboard";
import { NotificationsPanel } from "@/features/account/notifications-panel";
import type { AccountProfile } from "@/server/account/account-types";

export type AccountView = "profile" | "agent-hub" | "settings" | "usage" | "notifications";
const ACCOUNT_TITLES: Record<AccountView, string> = {
  profile: "Profile",
  "agent-hub": "Agent Hub",
  settings: "Settings",
  usage: "Usage",
  notifications: "Notifications",
};
export function AccountPanel({view,onClose,onOpenNav,profile,onProfileChange,profileError,onRetry,children,onOpenProject,onOpenChat,onNotificationsChanged}: {
  onOpenProject?:(id:string)=>void;onOpenChat?:(id:string)=>void;onNotificationsChanged?:()=>void;
  view:AccountView;onClose:()=>void;onOpenNav:()=>void;
  profile:AccountProfile|null;onProfileChange:(profile:AccountProfile)=>void;profileError:boolean;onRetry:()=>void;children?:ReactNode;
}) {
  const managementPage = view === "agent-hub" || view === "settings";
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border/55 px-3.5 md:h-12 md:px-4">
      <Button variant="ghost" size="icon" className="size-11 md:hidden" onClick={onOpenNav} aria-label="Open sidebar"><Menu className="size-4"/></Button>
      <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground md:size-8" onClick={onClose} aria-label="Back to chat" title="Back to chat"><ArrowLeft aria-hidden="true" className="size-4"/></Button>
      <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={ACCOUNT_TITLES[view]}>{ACCOUNT_TITLES[view]}</h1>
    </header>
    {managementPage ? <main data-onboarding-target={view==="agent-hub"?"agents":"settings"} aria-label={view === "agent-hub" ? "Agent Hub" : "Settings"} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</main> : <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1100px] px-5 py-8 sm:px-8 sm:py-10 lg:px-12">
        {view==="notifications"?<NotificationsPanel onOpenProject={onOpenProject} onOpenChat={onOpenChat} onNotificationsChanged={onNotificationsChanged}/>:view==="usage"?<UsageDashboard/>:profile?<ProfilePanel profile={profile} onChange={onProfileChange}/>:<div role="status" className="text-sm text-muted-foreground">{profileError?<><p>Could not load your profile.</p><Button variant="outline" className="mt-3" onClick={onRetry}>Try again</Button></>:"Loading profile…"}</div>}
      </div>
    </main>}
  </div>;
}
