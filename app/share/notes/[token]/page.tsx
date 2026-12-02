import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { SharedNotePasswordGate } from "@/features/notebooks/shared-note-password-gate";
import { getSharedNote, getSharedNoteAccess, noteShareCookieName } from "@/server/notebooks/note-sharing";
import { sharedNoteMetadata } from "@/server/notebooks/note-share-metadata";
import { SharedNoteTree } from "@/features/notebooks/shared-note-tree";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function generateMetadata({params}: {params:Promise<{token:string}>}): Promise<Metadata> {
  const {token} = await params;
  return sharedNoteMetadata(token);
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
