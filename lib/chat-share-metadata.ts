import { parseSharePreview, socialShareMetadata, type SharePreview } from "@/lib/share-preview-metadata";
import { getDatabase } from "@/lib/sqlite";

/** Metadata only: no chat title, messages, credentials, or account session are read here. */
function getPublicChatShareSocialPreview(shareId: string): SharePreview | undefined {
  if (!shareId || shareId.length > 128 || !shareId.trim()) return undefined;
  const row = getDatabase().prepare(`
    SELECT json_extract(data, '$.share.preview') AS preview
      FROM chats
     WHERE json_extract(data, '$.share.id') = ?
       AND json_type(data, '$.share.active') = 'true'
       AND COALESCE(json_extract(data, '$.share.passwordHash'), '') = ''
       AND json_type(data, '$.share.preview') = 'object'
     LIMIT 1
  `).get(shareId.trim()) as { preview: string } | undefined;
  return row ? parseSharePreview(JSON.parse(row.preview)) ?? undefined : undefined;
}

export function sharedChatMetadata(id?: string | string[]) {
  return socialShareMetadata("Shared chat", typeof id === "string" ? getPublicChatShareSocialPreview(id) : undefined);
}
