"use client";

import { useId, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { SHARE_PREVIEW_LIMITS, type SharePreview } from "@/shared/sharing/share-preview-metadata";

export function SocialPreviewFields({ defaultTitle, preview, busy, active, passwordProtected, onSave }: {
  defaultTitle: string; preview?: SharePreview; busy: boolean; active: boolean; passwordProtected: boolean;
  onSave: (preview: SharePreview) => Promise<boolean>;
}) {
  const id = useId();
  const [draft, setDraft] = useState(() => ({ title: preview?.title || "", description: preview?.description || "", imageUrl: preview?.imageUrl || "" }));
  const [saved, setSaved] = useState(false);
  const fields = [
    { key: "title", label: "Title", placeholder: defaultTitle, type: "text" },
    { key: "description", label: "Description", placeholder: "Optional summary", type: "text" },
    { key: "imageUrl", label: "Image URL", placeholder: "https://example.com/preview.png", type: "url" },
  ] as const;
  return <details className="rounded-lg border border-border px-3 py-2">
    <summary className="cursor-pointer rounded-sm py-1 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Social preview</summary>
    <form className="space-y-3 py-2" onSubmit={event=>{event.preventDefault();setSaved(false);void onSave(draft).then(setSaved);}}>
      <p className="text-xs text-muted-foreground">Optional link preview for public sharing. Custom fields are visible only while the link is active and not password-protected.{!active ? " This link is inactive." : passwordProtected ? " This link is currently protected." : ""}</p>
      {fields.map(field=><div key={field.key} className="space-y-1">
        <label htmlFor={id + "-" + field.key} className="text-xs font-medium">{field.label}</label>
        <Input id={id + "-" + field.key} type={field.type} value={draft[field.key]} placeholder={field.placeholder}
          maxLength={SHARE_PREVIEW_LIMITS[field.key]} disabled={busy}
          onChange={event=>{setDraft(current=>({...current,[field.key]:event.target.value}));setSaved(false);}}/>
      </div>)}
      <div className="flex items-center gap-2"><Button type="submit" variant="outline" disabled={busy} size="action">Save preview</Button>
        {saved ? <span role="status" className="text-xs text-muted-foreground">Preview saved</span> : null}</div>
    </form>
  </details>;
}
