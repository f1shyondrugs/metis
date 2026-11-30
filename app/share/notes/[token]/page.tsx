import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { SharedNotePasswordGate } from "@/components/notes/shared-note-password-gate";
import { getPublicNoteShareSocialPreview, getSharedNote, getSharedNoteAccess, noteShareCookieName } from "@/lib/note-sharing";
import { socialShareMetadata } from "@/lib/share-preview-metadata";
import { SharedNoteTree } from "@/components/notes/shared-note-tree";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function generateMetadata({params}: {params:Promise<{token:string}>}): Promise<Metadata> {
  const {token} = await params;
  return socialShareMetadata("Shared notes", getPublicNoteShareSocialPreview(token));
}

export default async function SharedNotePage({params}:{params:Promise<{token:string}>}) {
  const {token}=await params;
  const credential=(await cookies()).get(noteShareCookieName(token))?.value;
  const access=getSharedNoteAccess(token,credential);
  if(access==="not_found")notFound();
  if(access==="password_required")return <SharedNotePasswordGate token={token}/>;
  const share=getSharedNote(token,credential);
  if(!share)notFound();
  return <SharedNoteTree token={token} initialShare={share}/>;
}
