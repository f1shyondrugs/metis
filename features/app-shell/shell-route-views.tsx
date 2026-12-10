"use client";
import dynamic from "next/dynamic";


export const CalendarWorkspace = dynamic(() => import("@/features/calendar/calendar-workspace").then(mod => mod.CalendarWorkspace), {ssr:false});

export const AutomationsPanel = dynamic(() => import("@/features/automations/automations-panel").then((mod) => mod.AutomationsPanel));

export const CommandPalette = dynamic(() => import("@/features/app-shell/command-palette").then((mod) => mod.CommandPalette));

export const NotesVoid = dynamic(() => import("@/features/notebooks/notes-void").then((mod) => mod.NotesVoid));

export const NotesWorkspace = dynamic(() => import("@/features/notebooks/notes-workspace").then((mod) => mod.NotesWorkspace));

export const ProjectHome = dynamic(() => import("@/features/projects/project-home").then((mod) => mod.ProjectHome));

export const ProviderSetupDialog = dynamic(() => import("@/features/settings/providers/provider-setup-dialog").then((mod) => mod.ProviderSetupDialog));

export const AccountPanel = dynamic(() => import("@/features/account/account-panel").then(mod => mod.AccountPanel));

export const SettingsPanel = dynamic(() => import("@/features/settings/settings-panel").then((mod) => mod.SettingsPanel));

export const AgentHub = dynamic(() => import("@/features/agents/agent-hub").then((mod) => mod.AgentHub));

export const ClientOnboarding = dynamic(() => import("@/features/devices/client-onboarding-view").then(mod => mod.ClientOnboarding));

export const SetupWizard = dynamic(() => import("@/features/onboarding/setup-wizard").then((mod) => mod.SetupWizard));
