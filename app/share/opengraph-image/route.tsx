import { CHAT_SHARE_DESCRIPTION, publicChatShareTitle } from "@/server/chats/chat-share-metadata";
import { shareImageResponse } from "@/server/chats/share-og-image";
import { shareOgPreset } from "@/server/chats/share-og-layout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const preset = shareOgPreset("chat", CHAT_SHARE_DESCRIPTION);

export async function GET(req: Request) {
  const title = publicChatShareTitle(new URL(req.url).searchParams.get("id"));
  return shareImageResponse(title, preset);
}
