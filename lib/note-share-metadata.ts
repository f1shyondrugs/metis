import { getPublicNoteShareCard } from "@/lib/note-sharing";
import { getPublicBaseUrl } from "@/lib/public-base-settings";
import { publicShareUrl } from "@/lib/public-base-url";
import { socialShareMetadata } from "@/lib/share-preview-metadata";

export const NOTE_SHARE_DESCRIPTION = "View this notebook on Metis";

export function sharedNoteMetadata(token: string) {
  const card = getPublicNoteShareCard(token);
  if (!card) return socialShareMetadata("Shared notes");
  const imageUrl = card.preview?.imageUrl ??
    publicShareUrl(getPublicBaseUrl(), "/share/notes/" + encodeURIComponent(token) + "/opengraph-image");
  return socialShareMetadata("Shared notes", {
    title: card.title,
    description: card.preview?.description ?? NOTE_SHARE_DESCRIPTION,
    ...(imageUrl ? { imageUrl } : {}),
  });
}
