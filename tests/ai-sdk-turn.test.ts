import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { stepCountIs, streamText, tool } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import ts from "typescript";
import { z } from "zod";
import { AI_SDK_TURN_STEP_CEILING } from "../server/agents/agent-efficiency";
import type { ProviderContext } from "../server/providers/adapters/provider-support";

// Exercise the production adapter's actual closure and AI SDK stream. Only
// account/context setup and the model/Metis tool are substituted; no I/O tools,
// real provider requests or private account data are used.
const source = ts.createSourceFile("ai-sdk.ts", readFileSync(new URL("../server/providers/adapters/ai-sdk.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "runAiSdk");
assert.ok(fn);
const adapterSource = ts.transpileModule(fn.getText(source) + "\nrunAiSdk;", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

type FixtureMode = "normal" | "ceiling" | "empty" | "preamble" | "abort";
type ModelStream = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"];
type ModelPart = ModelStream extends ReadableStream<infer T> ? T : never;
const usage = {
  inputTokens: { total: 4, noCache: 4, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};

async function fixture(message: string, mode: FixtureMode, toolSteps = 7) {
  const { consumeAiStream } = await import("../server/providers/adapters/provider-support");
  const abort = new AbortController();
  const texts: string[] = [];
  const completed: number[] = [];
  const publishedTools: Parameters<ProviderContext["onTool"]>[0][] = [];
  let round = 0;
  const model = new MockLanguageModelV4({
    doStream: async options => {
      const current = ++round;
      if (current > 1) {
        assert.match(JSON.stringify(options.prompt.at(-1)), new RegExp(`fixture-result-${current - 1}`));
      }
      const callsTool = mode === "ceiling" || current <= toolSteps;
      const chunks: ModelPart[] = [{ type: "stream-start", warnings: [] }];
      if (callsTool) {
        if (mode === "preamble") {
          chunks.push({ type: "text-start", id: "preamble" }, { type: "text-delta", id: "preamble", delta: "Reading the fixture…" }, { type: "text-end", id: "preamble" });
        }
        chunks.push({ type: "tool-call", toolCallId: `fixture-${current}`, toolName: "read_fixture", input: JSON.stringify({ step: current }) });
      } else if (mode !== "empty" && mode !== "preamble") {
        chunks.push({ type: "text-start", id: "final" }, { type: "text-delta", id: "final", delta: "All fixture results read." }, { type: "text-end", id: "final" });
      }
      const finish = callsTool ? "tool-calls" : "stop";
      chunks.push({ type: "finish", finishReason: { unified: finish, raw: finish }, usage });
      return { stream: simulateReadableStream({ chunks, initialDelayInMs: null, chunkDelayInMs: null }) };
    },
  });
  const readFixture = tool({
    description: "Read a synthetic fixture result.",
    inputSchema: z.object({ step: z.number() }),
    execute: async ({ step }) => {
      completed.push(step);
      if (mode === "abort") abort.abort(new Error("Fixture cancelled"));
      return `fixture-result-${step}`;
    },
  });
  const run = vm.runInNewContext(adapterSource, {
    exports: {}, AI_SDK_TURN_STEP_CEILING, stepCountIs, streamText, consumeAiStream,
    agentToolsFor: () => ({ read_fixture: readFixture }),
    aiModel: () => model,
    modelMessages: () => [{ role: "user", content: message }],
    providerPrompt: () => "Read the fixture.",
    providerNativeSearchTools: () => ({}),
    providerOptionsFor: () => ({}),
    aiReasoningForSelection: () => undefined,
    effectiveModelParams: () => ({}),
    resolvedContextWindow: () => undefined,
    contextModeOf: () => undefined,
    estimateContextTokens: () => 0,
    waitForJobUserInput: async () => {},
    stripProviderReasoning: (messages: unknown) => messages,
  }) as (context: ProviderContext) => Promise<unknown>;
  const context = {
    job: { message }, chat: {}, connection: { providerKey: "compatible" },
    modelId: "fixture-model", signal: abort.signal,
    onText: (text: string) => texts.push(text),
    onTool: (event: Parameters<ProviderContext["onTool"]>[0]) => publishedTools.push(event),
    onThinking() {}, onStream() {}, onCompaction() {},
  } as unknown as ProviderContext;
  return { run: () => run(context), model, texts, completed, publishedTools };
}

test("plain-language requests and follow-ups both finish after more than four tool rounds", async () => {
  for (const prompt of [
    "Lies die sieben vorbereiteten Testwerte und antworte dann.",
    "continue",
    "Build fixture report:\n" + Array.from({ length: 9 }, (_, i) => `- Fixture ${i + 1}`).join("\n"),
  ]) {
    const f = await fixture(prompt, "normal");
    await f.run();
    assert.equal(f.model.doStreamCalls.length, 8);
    assert.deepEqual(f.completed, [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(f.publishedTools.filter(event => event.status === "completed").length, 7);
    assert.equal(f.texts.join(""), "All fixture results read.");
  }
});

test("a reply without tools still needs only one model request", async () => {
  const f = await fixture("Was ist der Status?", "normal", 0);
  await f.run();
  assert.equal(f.model.doStreamCalls.length, 1);
  assert.deepEqual(f.completed, []);
  assert.equal(f.texts.join(""), "All fixture results read.");
});

test("the uniform resource ceiling preserves completed tools but does not claim success", async () => {
  const f = await fixture("Weiter", "ceiling");
  await assert.rejects(f.run(), /run limit before writing a final answer/);
  assert.equal(f.model.doStreamCalls.length, AI_SDK_TURN_STEP_CEILING);
  assert.equal(f.completed.length, AI_SDK_TURN_STEP_CEILING);
  assert.equal(f.publishedTools.filter(event => event.status === "completed").length, AI_SDK_TURN_STEP_CEILING);
  assert.equal(f.texts.join(""), "");
});

test("a provider stopping after a tool without a final answer marks the turn incomplete, even with a preamble", async () => {
  for (const mode of ["empty", "preamble"] as const) {
    const f = await fixture("Read the fixture", mode, 1);
    await assert.rejects(f.run(), /stopped after tool calls without writing a final answer/);
    assert.equal(f.model.doStreamCalls.length, 2);
    assert.deepEqual(f.completed, [1]);
    assert.equal(f.texts.join(""), mode === "empty" ? "" : "Reading the fixture…");
  }
});

test("cancellation prevents any further model requests", async () => {
  const f = await fixture("Read the fixture", "abort");
  await assert.rejects(f.run(), /Fixture cancelled|aborted/i);
  assert.equal(f.model.doStreamCalls.length, 1);
  assert.deepEqual(f.completed, [1]);
});
