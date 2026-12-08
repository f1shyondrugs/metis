import { getDatabase } from "@/server/db/sqlite";
import { ownedSubchatParentSql } from "@/server/db/db-subchat-inbox";
import { projectModelOverride } from "@/server/projects/project-model-server";
import { chatModelChain } from "@/server/providers/model-chains";
import { resolveSubchatModelContract } from "@/server/providers/subchat-models";
import { applyCustomModelOptions } from "@/shared/model-picker/custom-model-options";
import { MAX_CUSTOM_MODEL_JSON_LENGTH, customGenerationFields } from "@/shared/model-picker/custom-generation-options";
import { modelParametersForModel, type ModelParamSelection } from "@/shared/model-picker/model-params";

export class SubchatRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type ModelOverride = { modelId?: unknown; modelOptions?: unknown };
export const hasOverride = (input: ModelOverride) => input.modelId !== undefined || input.modelOptions !== undefined;

// Sub-chats inherit project context through the authenticated delegation tree,
// even when their storage row has no project_id.
export function inheritedSubchatProject(owner: string, chatId: string) {
  const parent = getDatabase().prepare(`SELECT project_id, ${ownedSubchatParentSql} AS parent
    FROM chat_list WHERE id=? AND owner_id=?`);
  let id: string | null = chatId;
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const row = parent.get(id,owner) as { project_id: string | null; parent: string | null } | undefined;
    if (row?.project_id) return row.project_id;
    id = row?.parent ?? null;
  }
  return undefined;
}

export function selectSubchatOptions(owner: string, parentChatId: string, input: ModelOverride, base: {
  modelId?: string; modelParams?: ModelParamSelection[]; chatId?: string; projectId?: string; parentChain?: boolean;
}) {
  if (input.modelId !== undefined && (typeof input.modelId !== "string" || !input.modelId.trim() || input.modelId.length > 300))
    throw new SubchatRequestError(400, "Invalid model ID.");
  const project = projectModelOverride(base.projectId ?? inheritedSubchatProject(owner, parentChatId), owner);
  if (hasOverride(input) && (project || base.parentChain || (base.chatId && chatModelChain(owner, base.chatId))))
    throw new SubchatRequestError(409, "Model selection is locked by the project or model chain.");
  const model = resolveSubchatModelContract(owner, project?.modelId || (input.modelId as string | undefined) || base.modelId);
  if (!model) throw new SubchatRequestError(input.modelId ? 400 : 409, input.modelId ? "That model is unavailable for this account." : "This sub-chat’s model is no longer available.");
  let modelParams = project?.modelParams ?? (base.modelId === model.id ? base.modelParams : undefined);
  if (input.modelOptions !== undefined) {
    const options = input.modelOptions;
    if (!options || typeof options !== "object" || Array.isArray(options)) throw new SubchatRequestError(400, "modelOptions must be a JSON object.");
    const raw = JSON.stringify(options);
    if (raw.length > MAX_CUSTOM_MODEL_JSON_LENGTH) throw new SubchatRequestError(400, "Model options JSON is too large.");
    const parsed = applyCustomModelOptions(model, [], raw);
    if (!parsed.params) throw new SubchatRequestError(400, parsed.error);
    modelParams = parsed.params;
  }
  return { modelId: model.id, modelParams, projectLocked: !!project };
}

export function describeSubchatOptions(owner: string, id?: string) {
  const model = resolveSubchatModelContract(owner, id);
  return model ? { parameters: modelParametersForModel(model), customKeys: customGenerationFields(model.providerId) } : undefined;
}
