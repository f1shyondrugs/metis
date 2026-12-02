"use client";
import { useEffect, useRef, useState } from "react";
import { ChartNoAxesCombined, ChevronsUpDown, Download, Settings, UserRound, Puzzle, Bell, LogOut, Monitor, Moon } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { ProfileAvatar } from "@/features/account/profile-avatar";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { DesktopAppSettingsDialog } from "@/features/devices/desktop-app-settings-dialog";
import { DESKTOP_APP_DOWNLOAD_URL, useDesktopAvailable } from "@/features/devices/desktop-bridge";
import { useDesktopState } from "@/features/workspace/desktops/use-desktop-state";
import type { AccountProfile } from "@/server/account/account-types";
export function useAccountProfile(enabled: boolean) {
  const [profile,setProfile]=useState<AccountProfile|null>(null);
  const [error,setError]=useState(false),[revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!enabled) { setProfile(null);return; }
    const controller=new AbortController();setError(false);
    void fetch("/api/profile",{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw new Error("Could not load profile");
      setProfile((await response.json()).profile);
    }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[enabled,revision]);
  return {profile,setProfile,error,retry:()=>setRevision(value=>value+1)};
}
export function AccountMenu({profile,username,updateAvailable,onSettings,onProfile,onUsage,onAgentHub,unreadCount=0,onNotifications,onLogout,onReplayOnboarding,sleepMode,onSleepModeChange,sleepModeSaving=false,mobile=false}: {
  profile:AccountProfile|null;username:string;updateAvailable:boolean;
  onSettings:()=>void;onProfile:()=>void;onUsage:()=>void;onLogout:()=>void;onAgentHub?:()=>void;unreadCount?:number;onNotifications?:()=>void;onReplayOnboarding?:()=>void;mobile?:boolean;
  sleepMode?:boolean;onSleepModeChange?:(enabled:boolean)=>void;sleepModeSaving?:boolean;
}) {
  const desktop=useDesktopAvailable();
  const {state}=useDesktopState();
  const appUpdateAvailable=desktop&&state?.appUpdate?.available===true;
  const [appSettingsOpen,setAppSettingsOpen]=useState(false);
  const appSettingsRequested=useRef(false);
  const accountTrigger=useRef<HTMLButtonElement>(null);
  return <><DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button ref={accountTrigger} variant="ghost" className="h-12 w-full justify-start gap-2.5 px-2.5"
        aria-label="Open account menu" aria-description={sleepMode ? "Sleep mode active" : undefined}
        data-sleep-sky={sleepMode ? "" : undefined}>
        <span className="relative shrink-0"><ProfileAvatar profile={profile} name={username} className="size-8" />
          {sleepMode ? <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-background text-foreground ring-1 ring-border" aria-hidden="true"><Moon className="size-2.5" /></span> : <>
            {updateAvailable||appUpdateAvailable ? <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-primary ring-2 ring-background" aria-label={appUpdateAvailable?"App update available":"Update available"} /> : null}
            {unreadCount > 0 ? <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-destructive ring-2 ring-background" aria-label={`${unreadCount} unread notifications`} /> : null}
          </>}
        </span>
        <span className="min-w-0 flex-1 truncate text-left text-sm">{profile?.displayName || username}</span>
        <ChevronsUpDown className="size-3.5 text-muted-foreground" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="top" align="start" sideOffset={8} className="min-w-52" onCloseAutoFocus={event=>{
      if (!appSettingsRequested.current) return;
      event.preventDefault();
      appSettingsRequested.current=false;
      setAppSettingsOpen(true);
    }}>
      <div className="truncate px-2 py-2 text-xs text-muted-foreground">{username}</div>
      <DropdownMenuSeparator />
      {desktop !== null ? <>
        {desktop ? (
          <DropdownMenuItem className="min-h-11 gap-2 px-2" onSelect={()=>{appSettingsRequested.current=true;}}><Monitor /> App settings{appUpdateAvailable?<span className="ml-auto size-2 shrink-0 rounded-full bg-primary" aria-label="App update available"/>:null}</DropdownMenuItem>
        ) : (
          <DropdownMenuItem asChild className="min-h-11 gap-2 px-2">
            <a href={DESKTOP_APP_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer"><Download aria-hidden="true" /> Download the desktop app</a>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
      </> : null}
      <DropdownMenuItem className="min-h-11 gap-2 px-2" onSelect={onProfile}><UserRound /> Profile</DropdownMenuItem>
      {onNotifications ? <DropdownMenuItem className="min-h-11 gap-2 px-2" onSelect={onNotifications}><Bell /> Notifications{unreadCount > 0 ? <span className="ml-auto size-2 shrink-0 rounded-full bg-destructive" aria-label="Unread notifications" /> : null}</DropdownMenuItem> : null}
      {onSleepModeChange ? <DropdownMenuCheckboxItem
        className="min-h-11 gap-2 pl-2"
        checked={sleepMode === true}
        disabled={sleepMode === undefined || sleepModeSaving}
        onSelect={event => event.preventDefault()}
        onCheckedChange={onSleepModeChange}
      ><Moon aria-hidden="true" /> Sleep mode</DropdownMenuCheckboxItem> : null}
      {onAgentHub ? <DropdownMenuItem className="min-h-11 gap-2 px-2" onSelect={onAgentHub}><Puzzle /> Agent Hub</DropdownMenuItem> : null}
      <DropdownMenuItem className="min-h-11 gap-2 px-2" onSelect={onSettings}><Settings /> Settings{updateAvailable ? <span className="ml-auto size-2 shrink-0 rounded-full bg-primary" aria-label="Update available" /> : null}</DropdownMenuItem>
      <DropdownMenuItem className="min-h-11 gap-2 px-2" onSelect={onUsage}><ChartNoAxesCombined /> Usage</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem className="min-h-11 gap-2 px-2" onSelect={onLogout}><LogOut /> Logout</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  {desktop ? <DesktopAppSettingsDialog open={appSettingsOpen} onOpenChange={setAppSettingsOpen} mobile={mobile}
    returnFocus={()=>accountTrigger.current} onReplayOnboarding={onReplayOnboarding} /> : null}
  </>;
}
