"use client";
import { useState } from "react";
import { toast } from "sonner";

export function useSettingsMemories({
  onMemoriesChanged,
  onMemoryDeleted,
}: {
  onMemoriesChanged: () => void;
  onMemoryDeleted: (id: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [deletingMemoryIds, setDeletingMemoryIds] = useState<Set<string>>(
    () => new Set(),
  );

  async function addMemory() {
    const content = draft.trim();
    if (!content || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(
          (err as { error?: string }).error || "Could not add memory",
        );
      }
      setDraft("");
      onMemoriesChanged();
      toast.success("Memory saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not add memory");
    } finally {
      setBusy(false);
    }
  }

  async function removeMemory(id: string) {
    if (deletingMemoryIds.has(id)) return;
    setDeletingMemoryIds((current) => new Set(current).add(id));
    try {
      const res = await fetch(`/api/memories/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete");
      onMemoryDeleted(id);
      toast.success("Memory deleted");
    } catch {
      toast.error("Could not delete memory");
    } finally {
      setDeletingMemoryIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }

  return { draft, setDraft, busy, deletingMemoryIds, addMemory, removeMemory };
}
