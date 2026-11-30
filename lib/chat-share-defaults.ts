import type { ChatShareNoteSelection } from "./chat-share-note-artifacts";

export const DEFAULT_CHAT_SHARE_CONTENT = {
  attachments: true,
  thinking: true,
  tools: true,
  suggestions: true,
  sources: true,
  workspaces: true,
} satisfies Record<string, boolean>;

export type ChatShareContentChoices = { [Key in keyof typeof DEFAULT_CHAT_SHARE_CONTENT]: boolean };
export type ChatShareDraft = {
  content: ChatShareContentChoices;
  notes: Array<ChatShareNoteSelection & { title: string }>;
};
