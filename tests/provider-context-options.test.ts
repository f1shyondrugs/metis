import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { CUSTOM_GENERATION_OPTIONS_ID } from "../shared/model-picker/custom-generation-options";
import { anthropicProviderOptionsForSelection, compatibleProviderOptionsForSelection } from "../server/providers/runner";

test("compatible chat body receives only validated custom generation values", async () => {
  for (const providerKey of ["compatible", "ollama"]) {
    const connection = { id: "fixture", providerKey };
    let body: Record<string, unknown> | undefined;
    const provider = createOpenAICompatible({
      name: providerKey + "-fixture",
      baseURL: "https://fixture.invalid/v1",
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body));
        return Response.json({
          id: "completion-fixture", model: "fixture", created: 1,
          choices: [{ index: 0, message: { role: "assistant", content: "Fixture response" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
        });
      },
    }).chatModel("fixture");
    const extra = { id: CUSTOM_GENERATION_OPTIONS_ID, value: '{"temperature":0.2,"top_p":0.8,"stop":["fixture"]}' };
    await provider.doGenerate({
      prompt: [{ role: "user", content: [{ type: "text", text: "Fixture prompt" }] }],
      providerOptions: compatibleProviderOptionsForSelection(connection, "fixture", [extra]),
    });
    assert.ok(body);
    assert.deepEqual({ temperature: body.temperature, top_p: body.top_p, stop: body.stop },
      { temperature: 0.2, top_p: 0.8, stop: ["fixture"] });
    assert.equal(body.model, "fixture");
    assert.ok(Array.isArray(body.messages));
    assert.equal(Object.hasOwn(body, CUSTOM_GENERATION_OPTIONS_ID), false);
    assert.equal(compatibleProviderOptionsForSelection(connection, "fixture", [
      { ...extra, value: '{"temperature":0.2,"model":"other"}' },
    ]), undefined);
  }
  assert.equal(compatibleProviderOptionsForSelection({ id: "fixture", providerKey: "anthropic" }, "fixture", [
    { id: CUSTOM_GENERATION_OPTIONS_ID, value: '{"temperature":0.2}' },
  ]), undefined);
});

test("Anthropic 1M beta is sent only for explicit compatible selections", () => {
  assert.deepEqual(
    anthropicProviderOptionsForSelection("claude-sonnet-4.5", [{ id: "context", value: "1m" }]),
    { anthropic: { anthropicBeta: ["context-1m-2025-08-07"] } },
  );
  assert.equal(
    anthropicProviderOptionsForSelection("claude-sonnet-4.5", [{ id: "context", value: "200k" }]),
    undefined,
  );
  assert.equal(
    anthropicProviderOptionsForSelection("claude-sonnet-4.6", [{ id: "context", value: "1m" }]),
    undefined,
  );
});


test("OpenAI-compatible provider options forward reasoning_effort and keep GLM-5.3 thinking enabled", () => {
  const connection = { id: "zai-1", providerKey: "compatible" };
  assert.deepEqual(
    compatibleProviderOptionsForSelection(connection, "glm-5.3", [{ id: "effort", value: "max" }]),
    {
      "compatible-zai-1": {
        reasoningEffort: "max",
        thinking: { type: "enabled" },
      },
    },
  );
  assert.deepEqual(
    compatibleProviderOptionsForSelection(connection, "glm-5.3", [{ id: "effort", value: "medium" }]),
    {
      "compatible-zai-1": {
        reasoningEffort: "high",
        thinking: { type: "enabled" },
      },
    },
  );
  assert.equal(
    compatibleProviderOptionsForSelection(connection, "custom-model", [{ id: "effort", value: "none" }]),
    undefined,
  );
});
