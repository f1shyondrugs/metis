"use client";

import { BannerUpload } from "@/shared/attachments/banner-upload";
import { uploadNoteBanner } from "@/features/notebooks/note-banner-upload";
export { NoteIconPicker } from "./note-icon-picker";

export function NoteBannerUpload({ noteId, value, onChange }: {
  noteId: string; value: string | null | undefined; onChange: (cover: string | null) => void;
}) {
  return <BannerUpload key={noteId} value={value} onChange={onChange}
    uploadFile={(file, signal) => uploadNoteBanner(noteId, file, signal)}/>;
}
