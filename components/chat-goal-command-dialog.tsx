"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

export function ChatGoalCommandDialog({ initialGoal, onApply, onDismiss }: {
  initialGoal: string;
  onApply: (goal: string) => Promise<void>;
  onDismiss: () => void;
}) {
  const [value, setValue] = useState(initialGoal);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function apply(goal: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await onApply(goal);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the chat goal.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const goal = value.trim();
    if (goal) void apply(goal);
  }

  return <Dialog open onOpenChange={open => { if (!open && !inFlight.current) onDismiss(); }}>
    <DialogContent onCloseAutoFocus={event => event.preventDefault()} closeButtonDisabled={saving}>
      <DialogHeader>
        <DialogTitle>Chat goal</DialogTitle>
        <DialogDescription>Set the goal for this chat without sending or replacing your draft.</DialogDescription>
      </DialogHeader>
      <form className="space-y-3" onSubmit={submit}>
        <label className="grid gap-2 text-sm font-medium">
          Goal
          <Textarea autoFocus value={value} maxLength={4000} rows={4} disabled={saving}
            onChange={event => setValue(event.currentTarget.value)} placeholder="What should this chat accomplish?" />
        </label>
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          {initialGoal && <Button type="button" variant="ghost" disabled={saving} onClick={() => void apply("")}>Clear goal</Button>}
          <Button type="button" variant="outline" disabled={saving} onClick={onDismiss}>Cancel</Button>
          <Button type="submit" disabled={saving || !value.trim()}>{saving ? "Saving…" : "Save goal"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
