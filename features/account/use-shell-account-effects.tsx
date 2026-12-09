"use client";
import { useEffect } from "react";
import {
  INSTALLER_MAINTENANCE_EVENT,
  pollInstallerJob,
  reloadCompletedInstallerJob,
  UPDATE_JOB_STORAGE_KEY,
  type InstallerMaintenanceDetail,
} from "@/features/settings/sections/update-job-client";
import { installGlobalClientTelemetry } from "@/features/app-shell/client-telemetry";
import { loadFinishSound } from "@/features/settings/sections/finish-sound-storage";
import { SOUND_CUES_STORAGE_KEY } from "@/features/account/account-shell-contract";

type UseInstallShellTelemetryBindings = {

};
export function useInstallShellTelemetry(read: () => UseInstallShellTelemetryBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {

    } = read();
    installGlobalClientTelemetry();
  }, dependencies);
}

type UseShellGreetingClockBindings = {
  username: string;
  setGreeting: React.Dispatch<React.SetStateAction<string>>;
};
export function useShellGreetingClock(read: () => UseShellGreetingClockBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      username, setGreeting,
    } = read();
    const updateGreeting = () => {
      const hour = new Date().getHours();
      let timeGreeting = "Good afternoon";
      if (hour >= 5 && hour < 12) {
        timeGreeting = "Good morning";
      } else if (hour >= 18 || hour < 5) {
        timeGreeting = "Good evening";
      }

      const cleanName = username?.trim();
      const displayName = cleanName
        ? cleanName.charAt(0).toUpperCase() + cleanName.slice(1)
        : "";
      setGreeting(displayName ? `${timeGreeting}, ${displayName}` : timeGreeting);
    };

    updateGreeting();
    const timer = window.setInterval(updateGreeting, 60_000);
    return () => window.clearInterval(timer);
  }, dependencies);
}

type UseResetOnboardingReplayBindings = {
  setOnboardingReplayOwner: React.Dispatch<React.SetStateAction<string | null>>;
  authenticatedOwner: string | undefined;
};
export function useResetOnboardingReplay(read: () => UseResetOnboardingReplayBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setOnboardingReplayOwner, authenticatedOwner,
    } = read();
    setOnboardingReplayOwner(owner => owner === authenticatedOwner ? owner : null);
  }, dependencies);
}

type UseLoadSoundSettingsBindings = {
  setSoundCuesEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setFinishSound: React.Dispatch<React.SetStateAction<import("@/features/settings/sections/finish-sound-types").FinishSound | null>>;
  setNotificationsReady: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useLoadSoundSettings(read: () => UseLoadSoundSettingsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setSoundCuesEnabled, setFinishSound, setNotificationsReady,
    } = read();
    try {
      const soundSaved = localStorage.getItem(SOUND_CUES_STORAGE_KEY) === "true";
      setSoundCuesEnabled(soundSaved);
      setFinishSound(loadFinishSound());
    } catch {
      setSoundCuesEnabled(false);
      setFinishSound(null);
    } finally {
      setNotificationsReady(true);
    }
  }, dependencies);
}

type UseSaveSoundSettingsBindings = {
  notificationsReady: boolean;
  soundCuesEnabled: boolean;
};
export function useSaveSoundSettings(read: () => UseSaveSoundSettingsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      notificationsReady, soundCuesEnabled,
    } = read();
    if (!notificationsReady) return;
    try {
      localStorage.setItem(SOUND_CUES_STORAGE_KEY, String(soundCuesEnabled));
    } catch {
      // localStorage may be unavailable in private browsing contexts.
    }
  }, dependencies);
}

type UsePollShellStatusBindings = {
  refreshStatus: () => Promise<void>;
};
export function usePollShellStatus(read: () => UsePollShellStatusBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      refreshStatus,
    } = read();
    void refreshStatus();
    const t = setInterval(() => void refreshStatus(), 30000);
    return () => clearInterval(t);
  }, dependencies);
}

type UseLoadAuthenticatedResourcesBindings = {
  authed: boolean | null;
  loadModes: () => Promise<void>;
  loadMemories: () => Promise<void>;
  loadModels: () => Promise<void>;
};
export function useLoadAuthenticatedResources(read: () => UseLoadAuthenticatedResourcesBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, loadModes, loadMemories, loadModels,
    } = read();
    if (!authed) return;
    void loadModes();
    void loadMemories();
    void loadModels();
  }, dependencies);
}

type UseReadMaintenanceStatusBindings = {
  isHostAdmin?: boolean;
  setMaintenanceState: React.Dispatch<React.SetStateAction<{ active?: boolean | undefined; reason?: string | undefined; logs?: string[] | undefined; } | null>>;
};
export function useReadMaintenanceStatus(read: () => UseReadMaintenanceStatusBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setMaintenanceState, isHostAdmin,
    } = read();
     let active = true;
     const loadMaintenance = () => {
       void fetch("/api/system/maintenance", { cache: "no-store" })
         .then(async (response) => {
           const body = (await response.json().catch(() => ({}))) as { active?: boolean; jobId?: string; reason?: string; logs?: string[] };
           if (!active || !response.ok) return;
           setMaintenanceState(body);
           if (isHostAdmin && body.active && typeof body.jobId === "string" && body.jobId &&
               !window.localStorage.getItem(UPDATE_JOB_STORAGE_KEY)) {
             window.localStorage.setItem(UPDATE_JOB_STORAGE_KEY, body.jobId);
           }
           // Update controls are unmounted while maintenance is shown. Keep
           // checking the saved job here so completion can reload the new UI.
           if (body.active === false) {
             const jobId = window.localStorage.getItem(UPDATE_JOB_STORAGE_KEY);
             if (jobId) {
               const job = await pollInstallerJob(jobId);
               if (active) reloadCompletedInstallerJob(jobId, job);
             }
           }
         })
         .catch(() => undefined);
     };
     const activateMaintenance = (event: Event) => {
       const detail = (event as CustomEvent<InstallerMaintenanceDetail>).detail;
       if (detail?.active) setMaintenanceState(detail);
     };
     loadMaintenance();
     window.addEventListener(INSTALLER_MAINTENANCE_EVENT, activateMaintenance);
     const timer = window.setInterval(loadMaintenance, 2_000);
     return () => {
       active = false;
       window.removeEventListener(INSTALLER_MAINTENANCE_EVENT, activateMaintenance);
       window.clearInterval(timer);
     };
   }, dependencies);
}

type UseReadSetupStatusBindings = {
  setSetupStatus: React.Dispatch<React.SetStateAction<{ needed: boolean; hasUsers: boolean; } | null>>;
};
export function useReadSetupStatus(read: () => UseReadSetupStatusBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setSetupStatus,
    } = read();
     void fetch("/api/setup", { cache: "no-store" })
       .then(async (response) => {
         const body = (await response.json().catch(() => ({}))) as { needed?: boolean; hasUsers?: boolean };
         setSetupStatus((current) => current ?? { needed: Boolean(body.needed), hasUsers: Boolean(body.hasUsers) });
       })
       .catch(() => setSetupStatus((current) => current ?? { needed: false, hasUsers: true }));
   }, dependencies);
}
