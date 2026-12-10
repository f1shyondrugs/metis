"use client";

import type { AgentMode } from "@/server/db/types";
import { DEEP_RESEARCH_MODE_ID } from "@/shared/contracts/deep-research";
import { Telescope, ClipboardList, MessageSquare, Bot, Eye, Brain, Terminal, Globe2, SlidersHorizontal, ShieldAlert, FilePen, Unlock, Network } from "lucide-react";
import type { RuntimeMode } from "@/shared/contracts/runtime-mode";

export function ModeIcon({ mode, className }: { mode: AgentMode; className?: string }) {
  if (mode.id === DEEP_RESEARCH_MODE_ID || mode.icon === "telescope") return <Telescope className={className} />;
  if (mode.id === "plan") return <ClipboardList className={className} />;
  if (mode.id === "ask") return <MessageSquare className={className} />;
  if (mode.id === "agent") return <Bot className={className} />;
  if (mode.id === "orchestrator" || mode.icon === "network") return <Network className={className} />;
  if (mode.icon === "eye") return <Eye className={className} />;
  if (mode.icon === "brain") return <Brain className={className} />;
  if (mode.icon === "terminal") return <Terminal className={className} />;
  if (mode.icon === "browser") return <Globe2 className={className} />;
  return <SlidersHorizontal className={className} />;
}

export function RuntimeModeIcon({ mode, className }: { mode: RuntimeMode; className?: string }) {
  const Icon = mode === "approval-required" ? ShieldAlert : mode === "auto-accept-edits" ? FilePen : mode === "auto" ? Bot : Unlock;
  return <Icon className={className} />;
}
