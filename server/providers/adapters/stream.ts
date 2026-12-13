import { createAiUsageAccumulator } from "@/server/providers/ai-usage-accumulator";
import { createToolInputProgress } from "@/shared/contracts/tool-input-progress";
import { providerErrorWithCause } from "@/server/providers/provider-rate-limit";
import {
  streamText,
  tool,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { iterateUntilAborted } from "@/server/providers/stream-guard";
import { contextModeOf, lastMeasuredInputTokens } from "@/shared/model-picker/context-window";
import { stripRawToolMarkup } from "@/server/providers/tool-schema";
import { executeEmbeddedToolFallbacks, type EmbeddedToolExecution } from "@/server/providers/embedded-tool-fallback";
import {
  classifyToolKind,
  innerToolName,
  todosFromToolPayload,
} from "@/shared/contracts/tool-call-display";
import { subagentMetadataFromTool } from "@/shared/contracts/subagent-tool";
import { LoopGuard, toolCycleSignature } from "@/server/agents/agent-efficiency";
import { compactIfNeeded } from "@/server/providers/adapters/compaction";
import { type ProviderContext } from "@/server/providers/adapters/context";
import { parseToolInput, streamErrorText } from "@/server/providers/adapters/helpers";
import { effectiveModelParams, resolvedContextWindow } from "@/server/providers/adapters/token-usage";

export async function consumeAiStream(
  result: ReturnType<typeof streamText>,
  context: ProviderContext,
  fallbackTools: ToolSet,
  initiatingMessages: ModelMessage[],
  resumeEmbedded?: (
    messages: ModelMessage[],
  ) => ReturnType<typeof streamText>,
  reservedTokens = 0,
) {
  let textProduced = false;
  let finalStepProducedText = false;
  let toolsProduced = false;
  let finishReason = "";
  let conversation = initiatingMessages;
  let current = result;
  const inputProgress = createToolInputProgress(tool => context.onTool({
    ...tool, kind: tool.kind || classifyToolKind(tool.name, tool.input, tool.result),
  }));
  const loopGuard = new LoopGuard();
  let fallbackIndex = 0;
  const accumulator = createAiUsageAccumulator();
  const usage = accumulator.usage;

  const consumeRound = async (streamResult: ReturnType<typeof streamText>) => {
    finalStepProducedText = false;
    let providerError = "";
    let providerErrorCause: unknown;
    let rawText = "";
    let pendingText = "";
    let visibleText = "";
    const rawToolMarkup: string[] = [];
    let nativeTools = false;

    const emitText = (value: string) => {
      if (!value) return;
      if (value.trim()) textProduced = finalStepProducedText = true;
      visibleText += value;
      context.onText(value);
    };

    const drainText = (final = false) => {
      const XML_START = "<tool_call>";
      const XML_END = "</tool_call>";
      const ALT_START = "<|tool_call_begin|>";
      const ALT_END = "<|tool_call_end|>";
      const JSON_START = "```json";
      const markers = [XML_START, ALT_START, JSON_START];
      const hold = Math.max(...markers.map((marker) => marker.length)) - 1;

      while (pendingText) {
        const positions = markers
          .map((marker) => ({ marker, index: pendingText.indexOf(marker) }))
          .filter((entry) => entry.index >= 0)
          .sort((a, b) => a.index - b.index);
        const next = positions[0];
        if (!next) {
          if (final) {
            const cleaned = stripRawToolMarkup(pendingText)
              .replace(/<tool_call>[\s\S]*$/i, "")
              .replace(/<\|tool_call_begin\|>[\s\S]*$/i, "");
            emitText(cleaned);
            pendingText = "";
            return;
          }
          const flushLength = Math.max(0, pendingText.length - hold);
          if (!flushLength) return;
          const safe = pendingText.slice(0, flushLength);
          pendingText = pendingText.slice(flushLength);
          emitText(safe);
          continue;
        }

        if (next.index > 0) {
          const safe = pendingText.slice(0, next.index);
          pendingText = pendingText.slice(next.index);
          emitText(safe);
          continue;
        }

        if (next.marker === JSON_START) {
          const end = pendingText.indexOf("```", JSON_START.length);
          if (end < 0) {
            if (final) {
              emitText(stripRawToolMarkup(pendingText));
              pendingText = "";
            }
            return;
          }
          const block = pendingText.slice(0, end + 3);
          pendingText = pendingText.slice(end + 3);
          if (/"name"\s*:\s*"[^"]+"/.test(block)) rawToolMarkup.push(block);
          else emitText(block);
          continue;
        }

        const endMarker = next.marker === XML_START ? XML_END : ALT_END;
        const end = pendingText.indexOf(endMarker, next.marker.length);
        if (end < 0) {
          if (final) pendingText = "";
          return;
        }
        const block = pendingText.slice(0, end + endMarker.length);
        rawToolMarkup.push(block);
        pendingText = pendingText.slice(end + endMarker.length);
      }
    };

    try {
      for await (const part of iterateUntilAborted(
        streamResult.fullStream,
        context.signal,
      )) {
        context.onStream({
          type: part.type,
          ...(part.type === "text-delta" || part.type === "reasoning-delta"
            ? { text: part.text }
            : {}),
          ...(part.type === "tool-call"
            ? {
                toolCallId: part.toolCallId,
                toolName: part.toolName,
              }
            : {}),
          ...(part.type === "error"
            ? { error: streamErrorText(part.error) }
            : {}),
        });
        if (part.type === "start-step") {
          finalStepProducedText = false;
        } else if (part.type === "finish-step") {
          drainText(true);
        } else if (part.type === "text-delta") {
          rawText += part.text;
          pendingText += part.text;
          drainText(false);
        } else if (part.type === "error") {
          providerError = streamErrorText(part.error);
          providerErrorCause = part.error;
        } else if (part.type === "finish") {
          finishReason = part.finishReason;
        } else if (part.type === "tool-input-start") {
          nativeTools = true;
          toolsProduced = true;
          inputProgress.start(part.id, part.toolName);
        } else if (part.type === "tool-input-delta") {
          inputProgress.delta(part.id, part.delta);
        } else if (part.type === "tool-input-end") {
          inputProgress.end(part.id);
        } else if (part.type === "tool-call") {
          nativeTools = true;
          toolsProduced = true;
          const name =
            "toolName" in part ? String(part.toolName || "") : "tool";
          const input =
            "input" in part && part.input !== undefined
              ? JSON.stringify(part.input)
              : undefined;
          const parsedInput = input ? parseToolInput(input) : {};
          const displayName = innerToolName(name, parsedInput);
          const todos = todosFromToolPayload(input);
          const kind = classifyToolKind(displayName || name, parsedInput);
          const subagent = subagentMetadataFromTool(
            displayName || name,
            parsedInput,
            undefined,
            kind,
          );
          inputProgress.executing({
            id: part.toolCallId,
            name: displayName || name,
            status: "running",
            kind,
            ...(typeof parsedInput.path === "string"
              ? { path: parsedInput.path }
              : {}),
            ...(input ? { input } : {}),
            ...(todos?.length ? { todos } : {}),
            ...(subagent ? { subagent } : {}),
          });
        } else if (part.type === "tool-error" || part.type === "tool-output-denied") {
          inputProgress.publish({
            id: part.toolCallId, name: part.toolName, status: "error",
            result: part.type === "tool-error" ? streamErrorText(part.error) : "Tool execution denied.",
          });
        } else if (part.type === "tool-result") {
          nativeTools = true;
          toolsProduced = true;
          const resultText =
            "output" in part && part.output !== undefined
              ? JSON.stringify(part.output)
              : "result" in part && part.result !== undefined
                ? JSON.stringify(part.result)
                : undefined;
          const displayName = innerToolName(
            part.toolName,
            undefined,
            resultText,
          );
          const todos = todosFromToolPayload(undefined, resultText);
          const kind = classifyToolKind(
            displayName || part.toolName,
            undefined,
            resultText,
          );
          const subagent = subagentMetadataFromTool(
            displayName || part.toolName,
            undefined,
            resultText,
            kind,
          );
          inputProgress.publish({
            id: part.toolCallId,
            name: displayName || part.toolName,
            status: "completed",
            kind,
            ...(resultText ? { result: resultText } : {}),
            ...(todos?.length ? { todos } : {}),
            ...(subagent ? { subagent } : {}),
          });
        }
      }
      drainText(true);
      inputProgress.flush();
    } catch (error) {
      inputProgress.flush();
      const message = streamErrorText(error);
      context.onStream({ type: "error", error: message });
      throw providerErrorWithCause(message, error);
    }

    let executions: EmbeddedToolExecution[] = [];
    // Native tool-call parts already ran inside streamText. Do not execute the
    // same calls again just because the transcript also contained XML/JSON.
    if (!nativeTools && rawToolMarkup.length) {
      executions = await executeEmbeddedToolFallbacks(
        rawToolMarkup.join("\n"),
        async (call, index) => {
          const candidate = fallbackTools[call.name] as unknown as
            | {
                execute?: (
                  args: Record<string, unknown>,
                  options: Record<string, unknown>,
                ) => Promise<unknown> | unknown;
              }
            | undefined;
          if (!candidate?.execute)
            throw new Error(
              `Embedded tool ${call.name} is not available in this mode.`,
            );
          const callId = `fallback-${context.job.id}-${fallbackIndex + index}`;
          const input = JSON.stringify(call.args);
          const displayName = innerToolName(call.name, call.args);
          const kind = classifyToolKind(displayName || call.name, call.args);
          const inputTodos = todosFromToolPayload(input);
          context.onTool({
            id: callId,
            name: displayName || call.name,
            status: "running",
            kind,
            ...(typeof call.args.path === "string"
              ? { path: call.args.path }
              : {}),
            input,
            ...(inputTodos?.length ? { todos: inputTodos } : {}),
          });
          try {
            const output = await candidate.execute(call.args, {
              toolCallId: callId,
              messages: conversation,
              abortSignal: context.signal,
              context: undefined,
            });
            const resultText =
              typeof output === "string" ? output : JSON.stringify(output);
            const resultTodos = todosFromToolPayload(input, resultText);
            context.onTool({
              id: callId,
              name: displayName || call.name,
              status: "completed",
              kind,
              input,
              ...(resultText ? { result: resultText } : {}),
              ...(resultTodos?.length ? { todos: resultTodos } : {}),
            });
            return output;
          } catch (error) {
            const message = streamErrorText(error);
            context.onTool({
              id: callId,
              name: displayName || call.name,
              status: "error",
              kind,
              input,
              result: message,
            });
            throw error;
          }
        },
      );
      if (executions.length) {
        toolsProduced = true;
        finalStepProducedText = false;
      }
      const failed = executions.find((execution) => !execution.ok);
      if (failed)
        throw new Error(failed.error || `Embedded tool ${failed.name} failed.`);
      fallbackIndex += executions.length;
    }

    let roundUsage;
    try {
      roundUsage = await streamResult.usage;
    } catch (error) {
      const message = streamErrorText(error);
      context.onStream({ type: "error", error: message });
      throw providerErrorWithCause(providerError || message, providerErrorCause ?? error);
    }
    if (providerError) throw providerErrorWithCause(providerError, providerErrorCause);
    // `usage` sums every tool step of this stream; only the last step is the
    // size of a single request. Missing step data stays unmeasured.
    let lastRequest;
    try {
      lastRequest = (await streamResult.steps)?.at(-1)?.usage;
    } catch {
      lastRequest = undefined;
    }
    accumulator.add(roundUsage, lastRequest);
    void rawText;
    return { executions, visibleText };
  };

  // Every round compacts the full transcript again; announce it only once.
  let compactionAnnounced = false;
  for (;;) {
    const round = await consumeRound(current);
    if (context.signal?.aborted) throw context.signal.reason;
    if (!round.executions.length || !resumeEmbedded) break;
    const loop = loopGuard.observe({
      signature: toolCycleSignature(round.executions.map(execution => [
        execution.name, execution.args, execution.result,
      ] as const)),
      progressed: Boolean(round.visibleText.trim() || round.executions.length),
      failed: false,
    });
    if (loop.shouldStop) {
      throw new Error(
        `Provider agent loop stopped: ${loop.reason || "no progress"}.`,
      );
    }
    conversation = [
      ...conversation,
      {
        role: "assistant",
        content: [
          ...(round.visibleText.trim()
            ? [{ type: "text" as const, text: round.visibleText }]
            : []),
          ...round.executions.map((execution, index) => ({
            type: "tool-call" as const,
            toolCallId: `fallback-${context.job.id}-${fallbackIndex - round.executions.length + index}`,
            toolName: execution.name,
            input: execution.args,
          })),
        ],
      },
      {
        role: "tool",
        content: round.executions.map((execution, index) => ({
          type: "tool-result" as const,
          toolCallId: `fallback-${context.job.id}-${fallbackIndex - round.executions.length + index}`,
          toolName: execution.name,
          output: execution.ok
            ? {
                type: "text" as const,
                value:
                  typeof execution.result === "string"
                    ? execution.result
                    : JSON.stringify(execution.result ?? ""),
              }
            : {
                type: "error-text" as const,
                value: execution.error || "Tool failed.",
              },
        })),
      },
    ];
    const compactedConversation = compactIfNeeded(
      conversation,
      resolvedContextWindow(context),
      contextModeOf(effectiveModelParams(context.chat, context.job)),
      compactionAnnounced ? undefined : (event) => {
        context.onCompaction?.(event);
        if (event.status !== "started") compactionAnnounced = true;
      },
      usage.usedTokens ?? lastMeasuredInputTokens(context.chat),
      reservedTokens,
      false,
      context.onCompactionDecision,
    );
    current = resumeEmbedded(compactedConversation);
  }

  if (!textProduced && !toolsProduced) {
    const suffix = finishReason ? ` (finish reason: ${finishReason})` : "";
    throw new Error(`Provider returned no text output${suffix}.`);
  }
  if (toolsProduced && (!finalStepProducedText || finishReason === "tool-calls")) {
    throw new Error("The provider stopped after tool calls without writing a final answer. The task may be incomplete.");
  }
  return usage;
}
