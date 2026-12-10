import type { EditedFile } from "@/features/chat/transcript/edited-files";
import type { FileChangeRange } from "@/shared/attachments/file-change-ranges";
import type { ToolPart } from "@/shared/contracts/store-types";

export type EditDiffFocus = { toolId: string; range: FileChangeRange };
export type EditedFileDiffRequest = { file: EditedFile; chatId?: string; messageId?: string; tools?: ToolPart[]; focus?: EditDiffFocus };
