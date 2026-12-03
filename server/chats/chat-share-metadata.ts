import { getPublicBaseUrl } from "@/server/settings/public-base-settings";
import { publicShareUrl } from "@/shared/sharing/public-base-url";
import { socialShareMetadata } from "@/shared/sharing/share-preview-metadata";
import { getDatabase } from "@/server/db/sqlite";

export const CHAT_SHARE_DESCRIPTION = "View this chat on Metis";

/** Only active, unlocked public links may expose a chat title to crawlers. */
export function publicChatShareTitle(shareId: unknown): string | null {
  if (typeof shareId !== "string" || !shareId || shareId.length > 128 || shareId.trim() !== shareId) return null;
  const row = getDatabase().prepare(`
    SELECT json_extract(data, '$.title') AS title
    FROM chats
    WHERE json_extract(data, '$.share.id') = ?
      AND json_type(data, '$.share.active') = 'true'
      AND COALESCE(json_extract(data, '$.share.passwordHash'), '') = ''
      AND COALESCE(json_type(data, '$.incognito'), '') <> 'true'
    LIMIT 1
  `).get(shareId) as { title: unknown } | undefined;
  if (!row) return null;
  if (typeof row.title !== "string") return "Shared chat";
  return Array.from(row.title.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/gu, " ").trim())
    .slice(0, 120).join("") || "Shared chat";
}

export function sharedChatMetadata(id?: string | string[]) {
  const title = publicChatShareTitle(id);
  if (!title || typeof id !== "string") return socialShareMetadata("Shared chat");
  const url = publicShareUrl(getPublicBaseUrl(), "/share/opengraph-image?id=" + encodeURIComponent(id));
  return socialShareMetadata("Shared chat", { title, description: CHAT_SHARE_DESCRIPTION, ...(url ? {imageUrl: url} : {}) });
}
