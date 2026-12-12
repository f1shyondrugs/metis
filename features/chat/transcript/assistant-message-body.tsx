"use client";

import { memo, useCallback, type ComponentProps } from "react";
import { Brain } from "lucide-react";
import { brainPageHref, isBrainPageId } from "@/shared/contracts/note-brain";
import type { Msg, MsgAttachment, ToolPart } from "@/shared/contracts/chat-client";
import { FileEmbed } from "@/shared/attachments/file-embed";
import { mimeTypeFromFileName } from "@/shared/attachments/file-types";
import { StreamingMarkdown } from "@/shared/editor/markdown";
import { ThinkingBlock } from "@/shared/editor/thinking-block";
import { innerToolName, layoutAssistantParts, unwrapToolRecord } from "@/shared/contracts/tool-call-display";
import { cn } from "@/shared/ui/utils";
import { AssistantImageGallery } from "@/features/devices/assistant-image-gallery";
import { assistantGalleryImages, prepareAssistantMarkdown } from "@/features/devices/assistant-images";
import { detectedFileLinks, FileShareEmbed } from "@/features/chat/composer/attachment-surfaces";
import { RunEventDivider } from "@/features/chat/run/run-event-divider";
import { ResearchProgressCard } from "./research-progress-card";
import { partsFromFlat } from "./chat-message-parts";
import { researchTrackKey, type researchTracks } from "../../../shared/domain/chat/research-progress";
import { deriveAssistantView, stripAssistantControlBlocks, stripInlineThinkingBlocks } from "./message-projection";
import { ErrorMessageCard } from "./transcript-surfaces";
import { ContextCompactionRow } from "./context-compaction-row";
import { EditedFiles } from "./edited-files-view";
import { editedFilesForMessage } from "../../../shared/domain/chat/edited-files";
import { ToolCallGroup, type ToolCallData } from "./tool-call-chip";

type ToolGroupProps = ComponentProps<typeof ToolCallGroup>;
type Props = {
  message: Msg;
  activeChatId: string | null;
  researchTrackByTool: ReturnType<typeof researchTracks>;
  isResearchRunning: (runId: string) => boolean;
  modelLabel: (id: string) => string;
  bornAt?: number;
  toolBirths: ToolGroupProps["toolBirths"];
  workspaces: ToolGroupProps["workspaces"];
  hostnames: ToolGroupProps["hostnames"];
  editedFilesStreaming: boolean;
  buildDisabled: boolean;
  onOpenDiff: (tool: ToolCallData, messageId: string) => void;
  onOpenSubagent: NonNullable<ToolGroupProps["onOpenSubagent"]>;
  onOpenRaw: NonNullable<ToolGroupProps["onOpenRaw"]>;
  onOpenWorkspace: NonNullable<ToolGroupProps["onOpenWorkspace"]>;
  onBuildPlan: NonNullable<ToolGroupProps["onBuildPlan"]>;
  onOpenAttachment: (attachment: MsgAttachment) => void;
  onViewLogs?: (chatId: string) => void;
};

function noteBrainUpdate(tool: ToolPart) {
  if (tool.status !== "completed" || !/(?:^|__)(?:add|edit)_memory$/.test(innerToolName(tool.name, tool.input, tool.result))) return null;
  const result = unwrapToolRecord(tool.result);
  const marker = result?.noteBrainPage;
  if (!marker || typeof marker !== "object" || !("id" in marker) || !isBrainPageId(marker.id)) return null;
  if (result?.scope !== "project" && result?.scope !== "global") return null;
  return brainPageHref(marker.id);
}

/** Memoized: in a long transcript only messages whose snapshot or display
 * inputs changed re-render during a stream. Callers pass stable callbacks. */
export const AssistantMessageBody = memo(function AssistantMessageBody({
  message: m, activeChatId, researchTrackByTool, isResearchRunning, modelLabel,
  bornAt, toolBirths, workspaces, hostnames, editedFilesStreaming, buildDisabled,
  onOpenDiff, onOpenSubagent, onOpenRaw, onOpenWorkspace, onBuildPlan, onOpenAttachment, onViewLogs,
}: Props) {
  const diffSourceId = m.transcriptSourceId || m.id;
  const openDiff = useCallback((tool: ToolCallData) => onOpenDiff(tool, diffSourceId), [onOpenDiff, diffSourceId]);
  const { viewBlocks, imageBlocks, responseImages, lastBlockIndex, fileLinks, editedFiles } = deriveAssistantView(
    m, [m.content, m.parts, m.tools, m.attachments, m.thinking, m.thinkingDone, m.thinkingDurationMs, activeChatId], () => {
    const messageParts = m.parts?.length ? m.parts : partsFromFlat(m);
    const viewBlocks = layoutAssistantParts(messageParts);
    const hasNativeThinking = messageParts.some((part) => part.type === "thinking");
    const imageBlocks = viewBlocks.map((block) => block.type === "text"
      ? prepareAssistantMarkdown(stripAssistantControlBlocks(
          hasNativeThinking ? stripInlineThinkingBlocks(block.content) : block.content,
        ))
      : null);
    const attachmentImages = (m.attachments || []).filter((att) => att.kind === "image").flatMap((att) => {
      const src = att.storedName && activeChatId
        ? `/api/uploads/${activeChatId}/${encodeURIComponent(att.storedName)}`
        : att.previewUrl;
      return src ? [{ src, alt: att.name }] : [];
    });
    const sharedImageLinks = detectedFileLinks(m.content).filter((href) => {
      const name = href.includes("?")
        ? new URL(href, window.location.origin).searchParams.get("name") || ""
        : href.split("/").pop() || "";
      return mimeTypeFromFileName(name).startsWith("image/");
    }).map((src) => ({ src, alt: "Image" }));
    const inlineImageSources = new Set(imageBlocks.flatMap((block) => block?.images.map(({ src }) => src) || []));
    const responseImages = assistantGalleryImages([...attachmentImages, ...sharedImageLinks], inlineImageSources);
    const lastBlockIndex = viewBlocks.length - 1;
    const fileLinks = detectedFileLinks(m.content).filter(
      (href) => !inlineImageSources.has(href) && !responseImages.some((image) => image.src === href) && !m.attachments?.some(
        (attachment) =>
          attachment.storedName &&
          href.includes(encodeURIComponent(attachment.storedName)),
      ),
    );
    return { viewBlocks, imageBlocks, responseImages, lastBlockIndex, fileLinks, editedFiles: editedFilesForMessage(m) };
  });

  const noteBrainNotices = new Set<string>();
  return (
    <div className="assistant-message-text min-w-0 max-w-full text-[15px] leading-[1.55] text-foreground/95">
      {viewBlocks.map((block, bi, blocks) => {
        if (block.type === "provider-retry" || block.type === "model-switch" || block.type === "provider-wait") {
          return <RunEventDivider key={block.id} event={block}
            modelLabel={modelLabel} />;
        }
        if (block.type === "compaction") {
          return <ContextCompactionRow key={`compaction-${block.id ?? bi}`} event={block} />;
        }
        if (block.type === "thinking") {
          return (
            <ThinkingBlock
              key={`thinking-${bi}`}
              text={block.content}
              done={
                Boolean(block.done) ||
                Boolean(m.thinkingDone) ||
                !m.streaming
              }
              durationMs={
                block.durationMs ?? m.thinkingDurationMs
              }
            />
          );
        }
        if (block.type === "tools") {
          const trackers = block.tools.flatMap(tool => {
            const progress = researchTrackByTool.get(researchTrackKey(m.transcriptSourceId || m.id, tool.id));
            return progress ? [{ toolId: tool.id, progress }] : [];
          });
          const remainingTools = block.tools.filter(tool => !researchTrackByTool.has(researchTrackKey(m.transcriptSourceId || m.id, tool.id)));
          return (
            <div key={`tools-${block.tools[0]?.id ?? bi}`}>
            {trackers.map(({toolId, progress}) => <ResearchProgressCard key={toolId} progress={progress} running={isResearchRunning(progress.runId)} />)}
            {remainingTools.flatMap(tool => {
              const href = noteBrainUpdate(tool);
              if (!href || noteBrainNotices.has(tool.id)) return [];
              noteBrainNotices.add(tool.id);
              return [<a key={tool.id} href={href} className="mb-1 inline-flex min-h-7 items-center gap-2 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"><Brain className="size-3.5" />Note Brain updated</a>];
            })}
            {remainingTools.length ? <ToolCallGroup
              tools={remainingTools}
              messageId={m.id}
              toolBirths={toolBirths}
              thinking={block.thinking ? [{ text: block.thinking.content, done: block.thinking.done, durationMs: block.thinking.durationMs }] : undefined}
              live={Boolean(m.streaming) && bi === lastBlockIndex}
              autoExpand={bi === lastBlockIndex}
              onOpenDiff={openDiff}
              onOpenSubagent={onOpenSubagent}
              onOpenRaw={onOpenRaw}
              onOpenWorkspace={onOpenWorkspace}
              onBuildPlan={onBuildPlan}
              buildDisabled={buildDisabled}
              hostnames={hostnames}
              workspaces={workspaces}
            /> : null}
            </div>
          );
        }
        const displayContent = imageBlocks[bi]?.content || "";
        const hasLaterActivity = blocks.slice(bi + 1).some((candidate) => candidate.type !== "text");
        return (
          <div
            key={`text-${blocks.slice(0, bi).filter((item) => item.type === "text").length}`}
            data-agent-quote-text
            className={cn(
              "block w-full",
              hasLaterActivity && "text-[14px] leading-6 text-foreground/75",
              bi > 0 && blocks[bi - 1]?.type === "text" && "mt-3",
            )}
          >
            <StreamingMarkdown content={displayContent} streaming={Boolean(m.streaming)} initialBornAt={bornAt} thinkingDurationMs={m.thinkingDurationMs} inlineAssistantImages />
          </div>
        );
      })}
      <EditedFiles files={editedFiles} streaming={editedFilesStreaming} chatId={activeChatId || undefined} messageId={m.id} tools={[...(m.parts?.filter(part => part.type === "tool") || []) as ToolPart[], ...(m.tools || [])]} />
      {m.attachments?.some((att) => att.kind !== "image") ? (
        <div className="my-3 flex w-full min-w-0 flex-col gap-2">
          {m.attachments.filter((att) => att.kind !== "image").map((att) => {
            const href = att.storedName && activeChatId
              ? `/api/uploads/${activeChatId}/${encodeURIComponent(att.storedName)}`
              : att.previewUrl;
              return href ? <FileEmbed key={att.id} file={{...att,url:href}} className="w-full max-w-full shrink-0 rounded-lg border border-border/40 bg-background/40 max-h-96"/> : null;
          })}
        </div>
      ) : null}
      {fileLinks.map((href) => (
        <FileShareEmbed
          key={`file-share-${href}`}
          href={href}
          onOpen={onOpenAttachment}
        />
      ))}
      <AssistantImageGallery images={responseImages} />
      {m.errorMessage ? <ErrorMessageCard message={m.errorMessage} onViewLogs={onViewLogs && activeChatId ? () => onViewLogs(activeChatId) : undefined} /> : null}
    </div>
  );
});
