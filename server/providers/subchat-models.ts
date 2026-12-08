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
