// Thin barrel: the implementation lives in ./tool-display/*. Keep the public API stable.
export { isToolRunning } from "./tool-display/status";
export type { ToolKind } from "./tool-display/status";
export { unwrapToolRecord, noteReferencesFromToolPayload, innerToolName, toolSourceLabel, classifyToolKind, todosFromToolPayload, planFromToolPayload } from "./tool-display/payload";
export { workspaceIdFromLink, canvasFromToolPayload, hydrateCanvasPreview } from "./tool-display/canvas-preview";
export type { CanvasPreview } from "./tool-display/canvas-preview";
export { enrichToolDisplay, withEnrichedToolDisplay } from "./tool-display/enrichment";
export { layoutAssistantParts } from "./tool-display/layout";
export type { ContextCompactionBlock, AssistantViewBlock } from "./tool-display/layout";
export { resolveToolAction } from "./tool-display/action";
export type { ToolActionIcon, ToolActionCategory } from "./tool-display/action";
export { looksLikeStructuredPayload, compactToolPreview, toolCallHeadline, remoteClientHostnameMap } from "./tool-display/headline";
export { truncateToolText, compactFileDiff, toolGroupLabel, memoryCardFromPayload, formatThoughtDuration, activityGroupLabel } from "./tool-display/format";
export { messageLiveWeight, adoptOptimisticAssistantId, mergeChatMessages } from "./tool-display/message-merge";
export type { MergeableChatMessage } from "./tool-display/message-merge";
