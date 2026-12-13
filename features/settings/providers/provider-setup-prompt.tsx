"use client";
import React from "react";
import {KeyRound} from "lucide-react";

/** The ordinary chat empty state is also the first tour target before a provider exists. */
export function ProviderSetupPrompt({onClick,pending=false}:{onClick:()=>void;pending?:boolean}){
 return <button type="button" data-onboarding-target="chat"
  className="flex w-full items-center justify-between gap-4 rounded-xl border border-border/70 bg-card px-4 py-3 text-left transition-colors hover:bg-muted/35"
  onClick={onClick}>
  <span className="min-w-0">
   <span className="block text-sm font-medium">{pending?"Finish connecting your provider":"First add your provider"}</span>
   <span className="mt-1 block text-xs text-muted-foreground">{pending
    ?"Your connection is added but not verified yet. Open provider settings and select Check sign-in (or fix the connection error)."
    :"Choose a provider and connect an API key or OAuth account to start chatting."}</span>
  </span>
  <KeyRound className="size-5 shrink-0 text-muted-foreground"/>
 </button>;
}
