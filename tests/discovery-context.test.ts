import assert from "node:assert/strict";
import test from "node:test";
import {
  codexModelDiscoveryUrl,
  codexSpeedOptions,
  mergeDiscoveredContextWindow,
  parseDiscoveredModel,
  providerAdvertisedOptions,
} from "../server/providers/discovery";

test("parseDiscoveredModel keeps API context windows and does not infer", () => {
  const grok = parseDiscoveredModel({
    id: "grok-4",
    display_name: "Grok 4",
    context_length: 2_000_000,
  });
  assert.equal(grok?.contextWindow, 2_000_000);
  assert.equal(grok?.contextWindowDiscovered, true);

  const openai = parseDiscoveredModel({
    id: "gpt-5",
    object: "model",
    owned_by: "openai",
  });
  assert.equal(openai?.id, "gpt-5");
  assert.equal(openai?.contextWindow, undefined);
  assert.equal(openai?.contextWindowDiscovered, undefined);
});

test("mergeDiscoveredContextWindow prefers live API, then stored provider metadata, then catalog", () => {
  assert.equal(mergeDiscoveredContextWindow({
    discovered: 2_000_000,
    stored: 128_000,
    catalog: 256_000,
  }), 2_000_000);
  assert.equal(mergeDiscoveredContextWindow({
    stored: 202_752,
    catalog: 200_000,
  }), 202_752);
  assert.equal(mergeDiscoveredContextWindow({
    stored: 202_752,
  }), 202_752);
  assert.equal(mergeDiscoveredContextWindow({
    discovered: 0,
 catalog: 202_752,
 stored: 128_000,
 }), 128_000);
 assert.equal(mergeDiscoveredContextWindow({
 catalog: 400_000,
  }), 400_000);
  assert.equal(mergeDiscoveredContextWindow({}), undefined);
});

test("discovered model options come only from the provider payload", () => {
  assert.deepEqual(providerAdvertisedOptions({}), {
    parameters: [],
    defaultParams: [],
  });

  const parameters = [{
    id: "effort",
    values: [{ value: "low" }, { value: "max" }],
  }];
  const defaultParams = [{ id: "effort", value: "max" }];
  assert.deepEqual(providerAdvertisedOptions({ parameters, defaultParams }), {
    parameters,
    defaultParams,
  });
});

test("Codex fallback discovery reports the installed client version", () => {
  assert.equal(
    codexModelDiscoveryUrl("0.156.1"),
    "https://chatgpt.com/backend-api/codex/models?client_version=0.156.1",
  );
});

test("Codex speed options preserve provider-advertised service tiers", () => {
  assert.deepEqual(codexSpeedOptions({
    serviceTiers: [
      { id: "priority", name: "Fast", description: "1.5x speed" },
      { id: "ultrafast", name: "Ultrafast" },
      { id: "priority", name: "Duplicate" },
    ],
    defaultServiceTier: "priority",
  }), {
    parameter: {
      id: "speed",
      displayName: "Speed",
      values: [
        { value: "default", displayName: "Standard" },
        { value: "priority", displayName: "Fast" },
        { value: "ultrafast", displayName: "Ultrafast" },
      ],
    },
    defaultParam: { id: "speed", value: "priority" },
  });
  assert.deepEqual(codexSpeedOptions({ serviceTiers: [], defaultServiceTier: null }), {});
  assert.deepEqual(codexSpeedOptions({ additionalSpeedTiers: ["fast"] }), {
    parameter: { id: "speed", displayName: "Speed", values: [
      { value: "default", displayName: "Standard" },
      { value: "fast", displayName: "Fast" },
    ] },
    defaultParam: { id: "speed", value: "default" },
  });
});
