import { type LanguageModel } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { withGoogleToolSchemas } from "@/server/providers/google/tool-schema";
import { createGoogleVertex } from "@ai-sdk/google-vertex";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createXai } from "@ai-sdk/xai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { type Chat } from "@/server/db/db-store";
import { ollamaBaseUrls } from "@/server/providers/ollama/discovery";
import { type ProviderConnectionWithSecret } from "@/server/providers/provider-connections";
import { contextWindowForSelection } from "@/shared/model-picker/context-window";
import { customGenerationOptionsFromParams } from "@/shared/model-picker/custom-generation-options";
import { type ProviderContext } from "@/server/providers/adapters/context";
import { effectiveModelParams } from "@/server/providers/adapters/token-usage";

export function aiReasoningForSelection(
  providerKey: string,
  params?: ReadonlyArray<{ id: string; value: string }> | null,
): "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | undefined {
  const value = params?.find(
    (param) => param.id === "effort" || param.id === "reasoning",
  )?.value;
  if (!value) return providerKey === "codex" ? "none" : undefined;
  const allowed =
    providerKey === "anthropic" || providerKey === "google"
      ? ["none", "low", "medium", "high"]
      : ["none", "minimal", "low", "medium", "high", "xhigh"];
  return allowed.includes(value)
    ? (value as "none" | "minimal" | "low" | "medium" | "high" | "xhigh")
    : undefined;
}

export function aiModel(
  providerKey: string,
  modelId: string,
  connection: ProviderConnectionWithSecret,
): LanguageModel {
  const secret = connection.secret;
  const baseURL = providerKey === "ollama" && connection.baseUrl
    ? ollamaBaseUrls(connection.baseUrl).compatible
    : connection.baseUrl;
  if (
    providerKey === "openai" ||
    (providerKey === "codex" && connection.authType === "api_key")
  ) {
    const openai = createOpenAI({
      apiKey: secret,
      ...(baseURL ? { baseURL } : {}),
    });
    // The OpenAI provider uses Responses for every language model. New models
    // may reject Chat Completions outright, and Responses is the provider default.
    return openai.responses(modelId) as LanguageModel;
  }
  if (providerKey === "anthropic") {
    return createAnthropic({
      apiKey: secret,
      ...(baseURL ? { baseURL } : {}),
    }).messages(modelId);
  }
  if (providerKey === "google") {
    if (connection.authType === "vertex_adc") {
      return withGoogleToolSchemas(createGoogleVertex({
        project:
          typeof connection.config.project === "string"
            ? connection.config.project
            : undefined,
        location:
          typeof connection.config.location === "string"
            ? connection.config.location
            : undefined,
      }).languageModel(modelId));
    }
    return withGoogleToolSchemas(createGoogle({
      apiKey: secret,
      ...(baseURL ? { baseURL } : {}),
    }).chat(modelId));
  }
  if (providerKey === "xai") {
    return createXai({
      apiKey: secret,
      ...(baseURL ? { baseURL } : {}),
    }).responses(modelId);
  }
  if (providerKey === "openrouter") {
    return createOpenRouter({
      apiKey: secret,
      ...(baseURL ? { baseUrl: baseURL } : {}),
    }).chat(modelId);
  }
  if (providerKey === "ollama" || providerKey === "compatible") {
    if (!baseURL)
      throw new Error("An OpenAI-compatible connection requires a base URL.");
    return createOpenAICompatible({
      name: `${providerKey}-${connection.id}`,
      baseURL,
      ...(secret ? { apiKey: secret } : {}),
    }).chatModel(modelId);
  }
  throw new Error(`Provider ${providerKey} is not a chat API provider.`);
}

function selectedReasoningEffort(
  params?: ReadonlyArray<{ id: string; value: string }> | null,
) {
  return params?.find((param) => param.id === "effort" || param.id === "reasoning")?.value;
}

function isGlm53CompatibleModel(modelId: string) {
  return /(?:^|[\/:_-])glm[-_.]?5(?:[.-]?3|p3)(?:$|[\/:_-])/i.test(modelId.trim());
}

export function compatibleProviderOptionsForSelection(
  connection: Pick<ProviderConnectionWithSecret, "id" | "providerKey">,
  modelId: string,
  params?: ReadonlyArray<{ id: string; value: string }> | null,
) {
  const { providerKey, id } = connection;
  if (providerKey !== "compatible" && providerKey !== "ollama") return undefined;
  const scope = `${providerKey}-${id}`;
  const custom = customGenerationOptionsFromParams(params ?? undefined, providerKey);
  if (providerKey === "ollama") return custom ? { [scope]: custom } : undefined;
  const selected = selectedReasoningEffort(params);
  const glm53 = isGlm53CompatibleModel(modelId);
  let reasoningEffort = selected;
  if (glm53 && selected) {
    if (["none", "minimal", "low"].includes(selected)) reasoningEffort = "low";
    else if (["medium", "high"].includes(selected)) reasoningEffort = "high";
    else if (["xhigh", "max", "ultra"].includes(selected)) reasoningEffort = "max";
  }
  const options = {
    ...(reasoningEffort && reasoningEffort !== "none" ? { reasoningEffort } : {}),
    ...(glm53 ? { thinking: { type: "enabled" } } : {}),
    ...custom,
  };
  if (!Object.keys(options).length) return undefined;
  return { [scope]: options };
}

export function anthropicProviderOptionsForSelection(
  modelId: string,
  params?: ReadonlyArray<{ id: string; value: string }> | null,
) {
  const selectedWindow = contextWindowForSelection(
    { id: modelId, providerId: "anthropic" },
    params,
  );
  if (selectedWindow !== 1_000_000) return undefined;
  if (!/claude-(?:sonnet|opus)-(?:4(?:-|$)|4\.5(?:[-.]|$))/i.test(modelId))
    return undefined;
  return {
    anthropic: {
      anthropicBeta: ["context-1m-2025-08-07"],
    },
  };
}

export function providerOptionsFor(context: ProviderContext) {
  const params = effectiveModelParams(context.chat, context.job);
  if (context.connection.providerKey === "anthropic") {
    return anthropicProviderOptionsForSelection(context.modelId, params);
  }
  return compatibleProviderOptionsForSelection(context.connection, context.modelId, params);
}
