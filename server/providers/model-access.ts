import { getDatabase } from "@/server/db/sqlite";
import {
  findActiveConnection,
  getProviderConnection,
  getProviderConnectionSecret,
  listProviderModels,
} from "@/server/providers/provider-connections";
import { scheduleProviderModelRefresh } from "@/server/providers/discovery";
import { providerModelIdsMatch } from "@/server/providers/model-aliases";
import { isClaudeCliConnection } from "./claude-code/cli-login";
import { isProviderPaused } from "./provider-availability";
import { modelKey, parseModelKey } from "@/shared/model-picker/types";

const ALL_MODELS = "*";

export function ensureAllModelAccess(userId: string) {
  getDatabase().prepare(
    `INSERT OR IGNORE INTO user_model_permissions (user_id, model_id, created_at)
     VALUES (?, ?, ?)`,
  ).run(userId, ALL_MODELS, new Date().toISOString());
}

export function isModelAllowed(userId: string | undefined, modelId: string) {
  if (!userId) return false;

  const parsed = parseModelKey(modelId);
  if (!parsed.modelId.trim() || isProviderPaused(parsed.providerKey)) return false;

  // Explicit Cursor scopes must never fall back to another account, even
  // when the user has wildcard model permission. Raw legacy IDs retain their
  // existing permission behavior; the runner resolves their active connection.
  if (parsed.providerKey === "cursor" && parsed.connectionId) {
    const connection = getProviderConnection(parsed.connectionId, userId);
    if (!connection?.enabled || connection.providerKey !== "cursor") return false;
  }

  // Wildcard permission still requires an enabled provider connection.
  // Alias-match or refresh-on-miss so a stale provider_models cache does not
  // reject newly discovered IDs.
  if (parsed.providerKey !== "cursor") {
    const connection = parsed.connectionId
      ? getProviderConnection(parsed.connectionId, userId)
      : findActiveConnection(userId, parsed.providerKey);
    if (!connection?.enabled || connection.providerKey !== parsed.providerKey) return false;
    const discovered = listProviderModels(connection.id);
    if (isClaudeCliConnection(connection)) {
      if (!connection.lastCheckedAt || connection.lastError || !discovered.some(model => model.id === parsed.modelId)) return false;
      const scopedId = modelKey(parsed.providerKey, parsed.modelId, connection.id);
      return filterAllowedModels(userId, [{id: scopedId}]).length > 0;
    } else if (
      discovered.length > 0
      && !discovered.some((model) => providerModelIdsMatch(parsed.providerKey, parsed.modelId, model.id))
    ) {
      const secretConnection = getProviderConnectionSecret(connection.id, userId);
      if (secretConnection?.enabled) void scheduleProviderModelRefresh(secretConnection);
      else return false;
    }
  }

  const row = getDatabase().prepare(
    `SELECT 1
     FROM user_model_permissions
     WHERE user_id = ? AND (model_id = ? OR model_id = ? OR model_id = ?)
     LIMIT 1`,
  ).get(userId, modelId, ALL_MODELS, parsed.providerKey === "cursor" ? parsed.modelId : modelId);
  if (row) return true;

  if (parsed.providerKey === "cursor") return false;
  const connection = parsed.connectionId
    ? getProviderConnection(parsed.connectionId, userId)
    : findActiveConnection(userId, parsed.providerKey);
  return Boolean(connection?.enabled && connection.providerKey === parsed.providerKey);
}

export function filterAllowedModels<T extends { id: string }>(userId: string | undefined, models: T[]) {
  if (!userId) return [];
  const rows = getDatabase().prepare(
    "SELECT model_id as modelId FROM user_model_permissions WHERE user_id = ?",
  ).all(userId) as Array<{ modelId: string }>;
  const allowed = new Set(rows.map((row) => row.modelId));
  return models.filter((model) => {
    const parsed = parseModelKey(model.id);
    if (isProviderPaused(parsed.providerKey)) return false;
    if (allowed.has(ALL_MODELS) || allowed.has(model.id)) return true;
    return parsed.providerKey === "cursor" && allowed.has(parsed.modelId);
  });
}
