import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultParamsForModel,
  modelParametersForModel,
  providerNativeParams,
  sanitizeModelParams,
  stripRemovedModelParams,
} from "../shared/model-picker/model-params";

import { applyCustomModelOptions, customModelOptionsEditorText } from "../shared/model-picker/custom-model-options";
import { CUSTOM_GENERATION_OPTIONS_ID, customGenerationOptionsFromParams } from "../shared/model-picker/custom-generation-options";

const customFixtureModel = {
  id: "fixture",
  providerId: "compatible",
  parameters: [
    { id: "effort", values: [{ value: "low" }, { value: "high" }] },
    { id: "fast", values: [{ value: "true" }, { value: "false" }] },
    { id: "context", values: [], customNumber: { min: 1024, max: 8192, step: 256, allowMagnitudeSuffix: true } },
  ],
};

test("custom JSON overwrites selected keys and keeps the remaining chat options", () => {
  const prior = [{ id: "effort", value: "low" }, { id: "context", value: "2048" }];
  const applied = applyCustomModelOptions(customFixtureModel, prior, '{"reasoning":"high","fast":false,"temperature":0.25,"stop":["Stop"]}');
  assert.equal(applied.error, undefined);
  const params = applied.params!;
  assert.deepEqual(params.filter(item => item.id !== CUSTOM_GENERATION_OPTIONS_ID), [
    { id: "context", value: "2048" }, { id: "effort", value: "high" }, { id: "fast", value: "false" },
  ]);
  assert.deepEqual(customGenerationOptionsFromParams(params, "compatible"), { temperature: 0.25, stop: ["Stop"] });
  assert.deepEqual(applyCustomModelOptions(customFixtureModel, [], customModelOptionsEditorText(customFixtureModel, params)).params, params);
  assert.equal(customGenerationOptionsFromParams(applyCustomModelOptions(customFixtureModel, params, "{}").params, "compatible"), undefined);
  assert.ok(providerNativeParams(params).every(item => item.id !== CUSTOM_GENERATION_OPTIONS_ID));
  assert.equal(prior[0].value, "low");
});

test("custom JSON rejects invalid or protected fields atomically", () => {
  for (const raw of ["null", "[]", "{", '{"effort":"unknown"}', '{"context":700}', '{"effort":"high","reasoning":"low"}',
    '{"temperature":5}', '{"baseURL":"https://fixture.invalid"}', '{"messages":[]}', '{"tools":[]}', '{"max_tokens":5000}',
    '{"__proto__":{}}', '{"uncensored":true}', " ".repeat(4097)]) {
    assert.ok(applyCustomModelOptions(customFixtureModel, [], raw).error, raw.slice(0, 100));
  }
  assert.ok(applyCustomModelOptions({ ...customFixtureModel, providerId: "codex" }, [], '{"temperature":0.2}').error);
  assert.equal(applyCustomModelOptions({ ...customFixtureModel, providerId: "codex" }, [], '{"effort":"high"}').error, undefined);
});

test("known context metadata does not invent a provider context selector", () => {
  const parameters = modelParametersForModel({
    id: "gpt-5.6-luna",
    contextWindow: 1_000_000,
    parameters: [],
  });
  assert.equal(parameters.find((parameter) => parameter.id === "context"), undefined);
  assert.equal(defaultParamsForModel({ id: "gpt-5.6-luna", contextWindow: 1_000_000 }).some((param) => param.id === "context"), false);
});

test("provider-advertised contextWindow choices are normalized and ordered first", () => {
  const parameters = modelParametersForModel({
    id: "claude-sonnet-5",
    contextWindow: 1_000_000,
    parameters: [
      {
        id: "fast",
        values: [{ value: "false" }, { value: "true" }],
      },
      {
        id: "reasoning",
        displayName: "Effort",
        values: [{ value: "low" }, { value: "high" }],
      },
      {
        id: "contextWindow",
        displayName: "Context Window",
        values: [{ value: "200k", displayName: "200K" }, { value: "1m", displayName: "1M" }],
      },
    ],
    defaultParams: [{ id: "contextWindow", value: "200k" }],
  });
  assert.equal(parameters[0]?.id, "context");
  assert.equal(parameters[1]?.id, "effort");
  assert.deepEqual(parameters[0]?.values, [
    { value: "200k", displayName: "200K" },
    { value: "1m", displayName: "1M" },
  ]);
  assert.deepEqual(defaultParamsForModel({
    id: "claude-sonnet-5",
    contextWindow: 1_000_000,
    parameters: [{ id: "contextWindow", values: [{ value: "200k" }, { value: "1m" }] }],
    defaultParams: [{ id: "contextWindow", value: "200k" }],
  }), [{ id: "context", value: "200k" }]);
});

test("stored uncensored selections are stripped", () => {
  assert.deepEqual(
    stripRemovedModelParams([
      { id: "context", value: "max" },
      { id: "uncensored", value: "true" },
      { id: "effort", value: "high" },
    ]),
    [
      { id: "context", value: "max" },
      { id: "effort", value: "high" },
    ],
  );
});

test("provider reasoning and fast parameters are normalized without inventing values", () => {
  const parameters = modelParametersForModel({
    id: "gpt-5.6-luna",
    parameters: [
      {
        id: "reasoning",
        displayName: "Effort",
        values: [{ value: "low" }, { value: "high" }],
      },
      {
        id: "fast",
        values: [{ value: "false" }, { value: "true" }],
      },
    ],
  });
  assert.equal(parameters.find((parameter) => parameter.id === "effort")?.displayName, "Reasoning");
  assert.deepEqual(parameters.find((parameter) => parameter.id === "fast")?.values, [
    { value: "false" },
    { value: "true" },
  ]);
  assert.equal(parameters.some((parameter) => parameter.id === "uncensored"), false);
});

test("invalid and Metis-only parameters do not reach native providers", () => {
  const model = {
    id: "gpt-5.6",
    parameters: [{ id: "effort", values: [{ value: "low" }, { value: "high" }] }],
  };
  assert.deepEqual(sanitizeModelParams(model, [
    { id: "effort", value: "high" },
    { id: "effort", value: "invalid" },
  ]), [
    { id: "effort", value: "high" },
  ]);
  assert.deepEqual(providerNativeParams(model, [
    { id: "effort", value: "high" },
    { id: "context", value: "max" },
    { id: "unknown", value: "value" },
  ]), [{ id: "effort", value: "high" }]);
});


test("explicit provider values and concrete variants are preserved without fabricated max", () => {
 const context = modelParametersForModel({
 contextWindow: 1_000_000,
 parameters: [{ id: "context", values: [{ value: "unlimited" }, { value: "invalid" }] }],
 variants: [[{ id: "context", value: "272k" }]],
 }).find((parameter) => parameter.id === "context");
 assert.deepEqual(context?.values, [
   { value: "unlimited", displayName: "1M" },
   { value: "272k" },
 ]);
 assert.deepEqual(sanitizeModelParams({ parameters: [{ id: "effort", values: [{ value: "low" }] }] }, [
 { id: "effort", value: "low" },
 { id: "effort", value: "invalid" },
 null as never,
 ]), [{ id: "effort", value: "low" }]);
});

test("cursor models keep variant context options without a catalog window", () => {
 const context = modelParametersForModel({
 id: "grok-4.6",
 parameters: [{ id: "context", values: [{ value: "272k" }, { value: "1m" }, { value: "max" }] }],
 variants: [[{ id: "context", value: "272k" }], [{ id: "context", value: "1m" }]],
 }).find((parameter) => parameter.id === "context");
 assert.ok(context);
 assert.ok(context?.values.some((value) => value.value === "272k"));
 assert.ok(context?.values.some((value) => value.value === "1m" || value.value === "max"));
});

test("models without provider context options do not get a fabricated context row", () => {
  const context = modelParametersForModel({ id: "grok-4.6", displayName: "Grok 4.6" }).find((parameter) => parameter.id === "context");
  assert.equal(context, undefined);
});

test("native provider params keep context only when the provider owns that selector", () => {
  const params = [{ id: "context", value: "1m" }, { id: "effort", value: "high" }];
  assert.deepEqual(providerNativeParams(params), [{ id: "effort", value: "high" }]);
  assert.deepEqual(providerNativeParams(params, { includeContext: true }), params);
});



test("models do not get options or defaults inferred from provider or model ids", () => {
  for (const model of [
    { id: "gpt-5.4", providerId: "openai" },
    { id: "gpt-5.4", providerId: "compatible" },
    { id: "glm-5.3", providerId: "compatible" },
    { id: "custom-reasoner", providerId: "compatible", capabilities: { fast: true } },
  ]) {
    assert.deepEqual(modelParametersForModel(model), []);
    assert.deepEqual(defaultParamsForModel(model), []);
  }
});
