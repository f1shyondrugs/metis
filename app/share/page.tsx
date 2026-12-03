import type { Metadata } from "next";
import { sharedChatMetadata } from "@/server/chats/chat-share-metadata";
import SharedChatView from "./shared-chat-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }: {
  searchParams: Promise<{ id?: string | string[] }>;
}): Promise<Metadata> {
  const { id } = await searchParams;
  return sharedChatMetadata(id);
}

export default function SharedChatPage() {
  return <SharedChatView />;
}
