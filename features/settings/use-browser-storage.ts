"use client";
import { useCallback, useState } from "react";
import { toast } from "sonner";

export type BrowserStorageItem = {
  origin: string;
  storageTypes: string[];
  lastAccess?: string;
  sizeBytes: number;
  cookies: Array<{ name: string; domain: string; path: string; expires: number; size: number }>;
  localStorage: Array<{ key: string; value: string }>;
  sessionStorage: Array<{ key: string; value: string }>;
};

export function useBrowserStorage() {
  const [browserStorage, setBrowserStorage] = useState<BrowserStorageItem[]>([]);
  const [browserStorageLoading, setBrowserStorageLoading] = useState(false);
  const [browserStorageDraft, setBrowserStorageDraft] = useState({ type: "cookie" as "cookie" | "localStorage" | "sessionStorage", name: "", value: "" });
  const [browserStorageSaving, setBrowserStorageSaving] = useState(false);
  const [browserStorageError, setBrowserStorageError] = useState("");

  const loadBrowserStorage = useCallback(async () => {
    setBrowserStorageLoading(true);
    setBrowserStorageError("");
    try {
      const response = await fetch("/api/browser/storage", { cache: "no-store" });
      const data = (await response.json()) as { origins?: typeof browserStorage; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load browser storage");
      setBrowserStorage(data.origins || []);
    } catch (error) {
      setBrowserStorageError(error instanceof Error ? error.message : "Could not load browser storage");
    } finally {
      setBrowserStorageLoading(false);
    }
  }, []);

  const createBrowserStorage = useCallback(async (origin: string) => {
    if (!browserStorageDraft.name.trim()) return;
    setBrowserStorageSaving(true);
    try {
      const response = await fetch("/api/browser/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origin, ...browserStorageDraft, name: browserStorageDraft.name.trim() }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create browser storage entry");
      setBrowserStorageDraft((current) => ({ ...current, name: "", value: "" }));
      toast.success("Storage entry created");
      await loadBrowserStorage();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create browser storage entry");
    } finally {
      setBrowserStorageSaving(false);
    }
  }, [browserStorageDraft, loadBrowserStorage]);

  const clearBrowserStorage = useCallback(async (origin?: string) => {
    const response = await fetch("/api/browser/storage", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(origin ? { origin } : { all: true }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not clear browser storage");
    toast.success(origin ? `Browser data cleared for ${origin}` : "All browser data cleared");
    await loadBrowserStorage();
  }, [loadBrowserStorage]);

  return {
    browserStorage,
    browserStorageLoading,
    browserStorageDraft,
    setBrowserStorageDraft,
    browserStorageSaving,
    browserStorageError,
    loadBrowserStorage,
    createBrowserStorage,
    clearBrowserStorage,
  };
}
