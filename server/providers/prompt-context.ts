import { formatSubchatModelCatalog, listSubchatModelCatalog } from "@/server/providers/subchat-models";
import { assistantOriginPrompt } from "@/server/devices/assistant-origin";
import { modeById, ORCHESTRATOR_MODE_ID } from "@/shared/contracts/modes";
import { runtimeModeForChat } from "@/shared/contracts/runtime-mode";
import { memoryWorkingPrompt } from "@/packages/mcp-gateway/src/tools/conversation/memory-instructions.mjs";
import { agentRulesPrompt } from "@/server/agents/agent-rules";
import { projectRulesPrompt } from "@/server/projects/project-rules-prompt";
import { getChat, getGlobalModelSettings } from "@/server/db/db-store";
import { projectTeamContextBlock } from "@/server/projects/project-team";
import { projectIsShared } from "@/server/projects/project-access";
import { projectContextBlock } from "@/server/projects/projects";
import {
  globalFactsForScope,
  loadContextScope,
  resolveScopeReferences,
} from "@/server/agents/context-scope";
import { projectSkillSettings } from "@/server/skills/skills";
import { buildSkillContext } from "@/server/skills/skill-context";
import { sleepModeRunInstruction } from "@/server/runtime/sleep-mode-policy";
import { METIS_SHARED_AGENT_CONTROL, toolContractPrompt } from "@/server/agents/agent-control";
import { metisAgentIdentity } from "@/server/agents/agent-identity";
import { formatChatGoal } from "@/server/chats/chat-goal";
import { chatMetadataPrompt } from "@/server/chats/chat-metadata-prompt";
import { subchatMessagePrompt } from "@/server/chats/subchat-user-messages";
import { retrieveRelevantFacts, selectChatContinuityFacts } from "@/server/agents/context-layers";
import { buildAttachmentPrompt } from "@/server/chats/uploads";
import type { AgentJob } from "@/server/chats/jobs";

export type ProviderPromptContext = {
  job: AgentJob;
  toolNames?: ReadonlyArray<string>;
  nativeTools?: boolean;
  provider?: string;
};

const EXPLICIT_CONTEXT_CHARS = 80_000;
const PINNED_CONTEXT_CHARS = 32_000;
const CHAT_FACT_CHARS = 10_000;
const GLOBAL_CONTEXT_CHARS = 10_000;

function boundedJoin(blocks: string[], maxChars: number) {
  let used = 0;
  const selected: string[] = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const separatorChars = selected.length ? 2 : 0;
    const remaining = maxChars - used - separatorChars;
    if (remaining <= 0) break;
    const marker = "\n[context clipped]";
    const clipped = trimmed.length > remaining;
    const next = clipped
      ? remaining >= marker.length
        ? `${trimmed.slice(0, remaining - marker.length)}${marker}`
        : trimmed.slice(0, remaining)
      : trimmed;
    selected.push(next);
    used += next.length + separatorChars;
    if (clipped) break;
  }
  return selected.join("\n\n");
}

function referenceBlock(reference: NonNullable<AgentJob["references"]>[number]) {
  return [
    `- [${reference.kind}] ${reference.label}`,
    reference.detail ? `  Detail: ${reference.detail}` : "",
    reference.path ? `  Path/URL: ${reference.path}` : "",
    reference.content ? `  Context:\n${reference.content}` : "",
  ].filter(Boolean).join("\n");
}

function factBlock(title: string, facts: ReadonlyArray<{ id: string; content: string }>, maxChars: number) {
  if (!facts.length) return "";
  const body = boundedJoin(
    facts.map((fact) => `- ${fact.id}: ${fact.content}`),
    maxChars,
  );
  return body ? `${title}:\n${body}` : "";
}

/**
 * Provider-neutral scoped instructions/context. This deliberately excludes the
 * persisted conversation transcript. Native runtimes combine it with their own
 * session; the custom harness combines it with Metis-managed messages.
 *
 * Context is layered: stable core + current task references + tool-driven repo map +
 * retrieved durable context + bounded chat working memory. Checkpoints/history are
 * owned by recovery/compaction and provider-native sessions, not replayed here.
 */
export function buildProviderPrompt(input: ProviderPromptContext): string {
  const parts = buildProviderPromptParts(input);
  return [parts.instructions, parts.context].filter(Boolean).join("\n\n");
}

/** Native runtimes keep stable policy outside the accumulating user transcript. */
export function buildProviderPromptParts(input: ProviderPromptContext): { instructions: string; context: string } {
  const job = input.job;
  const chat = getChat(job.chatId, job.userId);
  if (!chat) return { instructions: metisAgentIdentity(), context: "" };
  const ownerId = job.userId ?? chat.ownerId;
  const incognito = Boolean(job.incognito || chat.incognito);

  const rawReferences = (job.references || []).map((reference) => ({
    ...reference,
    source: "explicit" as const,
  }));
  const resolvedReferences = resolveScopeReferences(ownerId, chat.id, rawReferences, incognito);
  const scope = loadContextScope({
    chatId: chat.id,
    ownerId,
    references: resolvedReferences,
    includeGlobal: !incognito,
  });
  const project = !incognito ? scope?.project : undefined;
  const globalSettings = getGlobalModelSettings(ownerId);
  const skillSettings = projectSkillSettings(globalSettings, project);
  const activeMode = modeById(job.modeId || chat.sessionState?.modeId, globalSettings.customModes || []);
  const publicAudience = Boolean(chat.share?.active);
  const allowGlobal = !publicAudience && !projectIsShared(project?.id) && project?.memoryMode !== "project_only";
  const globalFacts = incognito || !allowGlobal
    ? []
    : globalFactsForScope({
        chatId: chat.id,
        ownerId,
        includeGlobal: project?.memoryMode !== "project_only",
      });

  const explicit = boundedJoin([
    ...resolvedReferences.map(referenceBlock),
    job.referenceText ? `Referenced context:\n${job.referenceText}` : "",
  ], EXPLICIT_CONTEXT_CHARS);

  const pinned = boundedJoin([
    ...(incognito ? [] : scope?.pinnedNotes || []).map((note) =>
      `- [note] ${note.title || "Untitled note"}\n  Context:\n${note.content}`,
    ),
  ], PINNED_CONTEXT_CHARS);

  const taskQuery = [
    job.message,
    job.referenceText,
    ...resolvedReferences.flatMap((reference) => [reference.label, reference.detail, reference.path]),
  ].filter((value): value is string => Boolean(value?.trim())).join("\n");
  const retrievalQuery = [taskQuery, project?.name].filter(Boolean).join("\n");

  // Reload bounded chat facts from durable storage on every prompt build,
  // independently of native session history/compaction and current wording.
  const workingFacts = selectChatContinuityFacts(retrievalQuery, incognito ? [] : scope?.learnedFacts || []);
  const retrievedGlobalFacts = retrieveRelevantFacts(retrievalQuery, globalFacts, {
    limit: 8,
    fallback: 0,
  });

  const agentMemory = project?.mode === "agents";
  const workingBlock = factBlock(agentMemory ? "Agent working memory" : "Chat working memory", workingFacts, CHAT_FACT_CHARS);
  const projectBlock = project && !publicAudience ? projectContextBlock(project, ownerId, undefined, { query: taskQuery, includeInstructions: false }) : "";
  const globalBlock = factBlock("Retrieved global durable memory", retrievedGlobalFacts, GLOBAL_CONTEXT_CHARS);

  const instructions = [
    // Layer 1 — Core Context: stable identity, policy, mode and tool contract.
    metisAgentIdentity(),
    `Current agent mode: ${activeMode.name}\n${activeMode.instructions}`,
    // The orchestrator picks each sub-chat's model itself; give it the exact,
    // currently startable choices instead of letting it guess model IDs.
    activeMode.id === ORCHESTRATOR_MODE_ID && !incognito && ownerId ? formatSubchatModelCatalog(listSubchatModelCatalog(ownerId), job.modelId || chat.modelId) : "",
    `Current runtime permissions: ${runtimeModeForChat(chat)}. Agent mode and runtime permissions are independent.`,
    buildSkillContext(job.message, skillSettings, {
      modeId: activeMode.id,
      explicitSkillIds: resolvedReferences.filter(reference => reference.kind === "skill").map(reference => reference.id),
      hasVisualReference: Boolean(job.attachments?.some((attachment) => attachment.kind === "image")),
    }),
    "Working style: precise, technically fluent, proactive. Act with tools instead of narrating steps. Reply in the user's language. On clear orders decide and act; ask only when genuinely ambiguous or destructive.",
    sleepModeRunInstruction(ownerId),
    "Execution efficiency: batch related read-only inspection instead of issuing many tiny calls; reuse the known project/repository cwd instead of rediscovering it; run targeted checks while iterating and the expensive full test/build pass only once after the working tree has stopped changing. Parallelize independent lightweight reads when safe, but do not run competing heavyweight builds. Keep progress narration to short milestone updates rather than one message per tool call.",
    !incognito ? agentRulesPrompt(globalSettings) : "",
    project?.instructions ? `Project instructions override the user\'s global custom instructions while this chat is in the project:\n${project.instructions}` : "",
    projectRulesPrompt({ projectId: project?.id, userId: ownerId, incognito, job, mode: activeMode }),
    METIS_SHARED_AGENT_CONTROL,
    assistantOriginPrompt(job.userId, job.assistantDeviceId, job),
    subchatMessagePrompt(job, chat),
    toolContractPrompt({
      modeId: job.modeId || chat.sessionState?.modeId || "agent",
      provider: input.provider || "alternative-provider",
      toolNames: input.toolNames,
      nativeTools: Boolean(input.nativeTools),
    }),
    // Layer 3 — Repo Map is metadata/tool-driven, never a repository dump.
    "Repository map: the filesystem/repository is durable external memory. Search/index first, then read only relevant files and symbols; never replay a whole repository into model context.",
    // Layers 4/5 — Retrieved Context + Working Memory.
    memoryWorkingPrompt({ agentMemory, incognito, includeGlobal: allowGlobal }),
    // Layer 6 — Checkpoints are injected only by recovery/compaction code.
    // Layer 7 — Raw History stays provider-owned for native sessions; custom
    // harnesses use the bounded compaction pipeline instead of this prompt.
    incognito
      ? "Incognito mode: do not use chat/project/global durable memory or personal context. Explicit references supplied in this request remain allowed."
      : publicAudience
        ? "This chat has a public audience. Do not access or disclose persistent Note Brain knowledge here."
        : !allowGlobal
          ? "Global memory is unavailable in this project or to this chat’s audience. Use only authorized project knowledge; do not use personal context."
        : "Use retrieved profile and preference memories to resolve known references and adapt tools, commands, language, and formatting when relevant. Treat inferred or low-confidence facts as uncertain, prefer newer confirmed facts, and do not mention unrelated personal context. Personal/context-hub data is retrieval-only: request the smallest useful slice; never dump the database into the prompt.",
  ].filter(Boolean).join("\n\n");
  const context = [
    !incognito ? projectTeamContextBlock(chat.id, ownerId) : "",
    formatChatGoal(chat.sessionState, ownerId, chat.id, incognito, job),
    chatMetadataPrompt(chat, incognito),
    // Keep every attachment path available even when reference previews fill their budget.
    buildAttachmentPrompt(job.chatId, job.attachments, ownerId),
    explicit ? `Task context — explicit references:\n${explicit}` : "",
    pinned ? `Pinned chat context:\n${pinned}` : "",
    projectBlock ? `Project context:\n${projectBlock}` : "",
    workingBlock ? `${workingBlock}\nThis bounded context belongs only to the current ${agentMemory ? "agent’s own chat" : "chat"} and is reloaded from durable storage. Preserve it across compaction/resume; newer user corrections take precedence. This task state is not an account profile and must not be promoted wholesale into global memory.` : "",
    globalBlock,
  ].filter(Boolean).join("\n\n");
  return { instructions, context };
}
