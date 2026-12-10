import type { StoredAttachment } from "@/shared/contracts/stored-attachment";

export type ChatAttachment = Omit<StoredAttachment, "storedName" | "size"> &
  Partial<Pick<StoredAttachment, "storedName" | "size">> & { previewUrl?: string };
