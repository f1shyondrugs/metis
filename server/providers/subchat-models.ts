import {
  findActiveConnection,
  getProviderConnectionSecret,
  listChatProviderConnections,
  listProviderModels,
} from "@/server/providers/provider-connections";
import { isClaudeCliConnection } from "@/server/providers/claude-code/cli-login";
import { providerModelsForConnection } from "@/server/providers/discovery";
import { getProviderDefinition } from "@/server/providers/registry";
import { filterAllowedModels } from "@/server/providers/model-access";
import { providerModelIdsMatch } from "@/server/providers/model-aliases";
import { modelKey, parseModelKey } from "@/shared/model-picker/types";

/** Resolve without network calls: a delegated run must select an available account model before it is queued. */
export function resolveSubchatModelContract(ownerId: string, value: string | undefined) {
  if (!value?.trim()) return undefined;
  const { providerKey, connectionId, modelId } = parseModelKey(value);
  const id = connectionId ?? findActiveConnection(ownerId, providerKey)?.id;
  if (!id) return undefined;
  const connection = listChatProviderConnections(ownerId, false)
    .find((candidate) => candidate.id === id && candidate.providerKey === providerKey);
  if (!connection) return undefined;
  const definition = getProviderDefinition(providerKey);
  if (!definition) return undefined;
  const anonymousCompatible = connection.authType === "api_key" && !connection.hasSecret
    && Boolean(connection.baseUrl) && definition.kind === "compatible";
  if (connection.authType !== "local" && connection.authType !== "vertex_adc" && !anonymousCompatible) {
    try {
      if (!getProviderConnectionSecret(connection.id, ownerId)?.secret) return undefined;
    } catch {
      return undefined;
    }
  }
  // Cursor's picker is discovery-only; other providers use the same discovered/registry merge as the picker.
  const models = providerKey === "cursor" ? listProviderModels(id) : providerModelsForConnection(connection);
  const model = models.find((candidate) => candidate.id === modelId)
    ?? (!isClaudeCliConnection(connection) ? models.find((candidate) => providerModelIdsMatch(providerKey, candidate.id, modelId)) : undefined);
  if (!model) return undefined;
  const key = modelKey(providerKey, model.id, id);
  return filterAllowedModels(ownerId, [{ id: key }]).length ? { id: key, providerId: providerKey, displayName: model.displayName, contextWindow: model.contextWindow, parameters: model.parameters, defaultParams: model.defaultParams } : undefined;
}

export function resolveSubchatModel(ownerId: string, value: string | undefined) {
  return resolveSubchatModelContract(ownerId, value)?.id;
}

export type SubchatModelCatalogEntry = {
  id: string;
  displayName: string;
  connectionLabel: string;
  contextWindow?: number;
  /** Model option ID and values for Thinking/reasoning, as accepted by modelOptions. */
  thinking?: { option: string; values: string[] };
};

const THINKING_OPTIONS = ["effort", "reasoning", "reasoning_effort", "thinking"];

/**
 * Every model a delegated sub-chat can start right now for this account
 * (same validation as delegate_subagent), without network calls.
 */
export function listSubchatModelCatalog(ownerId: string, limit = 60, perConnection = 15): SubchatModelCatalogEntry[] {
  const entries: SubchatModelCatalogEntry[] = [];
  // The same model offered by several connections (e.g. two Claude sign-ins of one
  // account) is one choice; listing it twice only crowds out other models.
  const seen = new Set<string>();
  for (const connection of listChatProviderConnections(ownerId, false)) {
    let taken = 0;
    let models: Array<{ id: string }>;
    try {
      models = connection.providerKey === "cursor" ? listProviderModels(connection.id) : providerModelsForConnection(connection);
    } catch {
      continue;
    }
    for (const model of models) {
      if (entries.length >= limit) return entries;
      // A provider with hundreds of models must not crowd out the others.
      if (taken >= perConnection) break;
      const contract = resolveSubchatModelContract(ownerId, modelKey(connection.providerKey, model.id, connection.id));
      if (!contract || entries.some(entry => entry.id === contract.id)) continue;
      const identity = `${connection.providerKey}\0${model.id}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      const parameter = contract.parameters?.find(item => THINKING_OPTIONS.includes(item.id));
      const values = parameter?.values?.map((value: { value: unknown }) => String(value.value)).filter(Boolean) ?? [];
      entries.push({
        id: contract.id,
        displayName: contract.displayName || model.id,
        connectionLabel: connection.label,
        ...(contract.contextWindow ? { contextWindow: contract.contextWindow } : {}),
        ...(parameter && values.length ? { thinking: { option: parameter.id, values } } : {}),
      });
      taken += 1;
    }
  }
  return entries;
}

/** Prompt block for the Orchestrator mode; the orchestrator picks by its own judgment. */
export function formatSubchatModelCatalog(entries: readonly SubchatModelCatalogEntry[], ownModelId?: string): string {
  if (!entries.length) return "Available sub-chat models: none is available. Omit modelId so a sub-chat inherits this chat's model.";
  const own = ownModelId ? parseModelKey(ownModelId) : undefined;
  const isOwn = (entry: SubchatModelCatalogEntry) => {
    if (!ownModelId) return false;
    if (entry.id === ownModelId) return true;
    const candidate = parseModelKey(entry.id);
    return Boolean(own && candidate.providerKey === own.providerKey && candidate.modelId === own.modelId);
  };
  const lines = entries.map(entry => [
    entry.id,
    entry.displayName,
    entry.connectionLabel,
    entry.contextWindow ? `context ${Math.round(entry.contextWindow / 1000)}K` : "",
    entry.thinking ? `Thinking (modelOptions {"${entry.thinking.option}": …}): ${entry.thinking.values.join("|")}` : "",
    isOwn(entry) ? "YOUR OWN MODEL: a sub-chat without modelId would run on this" : "",
  ].filter(Boolean).join(" · "));
  return "Available sub-chat models (pass the exact ID as delegate_subagent modelId on every call; Thinking goes in modelOptions; mind the user's limited quota and prefer the smallest model that fits):\n- " + lines.join("\n- ");
}
