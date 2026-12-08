import { NOTE_SHARE_DESCRIPTION } from "@/server/notebooks/note-share-metadata";
import { getPublicNoteShareAppearance } from "@/server/notebooks/note-sharing";
import { shareImageResponse, unavailableShareImage } from "@/server/chats/share-og-image";
import { shareOgPreset } from "@/server/chats/share-og-layout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const appearance = await getPublicNoteShareAppearance(token);
  if (!appearance) return unavailableShareImage();
  return shareImageResponse(appearance.title, shareOgPreset("note", NOTE_SHARE_DESCRIPTION, !!appearance.banner), appearance);
}
