import assert from "node:assert/strict";
import test from "node:test";
import { readRunStream, type RunStreamEvent } from "../features/chat/run/run-stream-client";

const encode = (text: string) => new TextEncoder().encode(text);
const frame = (id: number, event: string, value: unknown) =>
  `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(value)}\n\n`;

function response(...chunks: Uint8Array[]) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  }));
}

async function collect(options: Parameters<typeof readRunStream>[0]) {
  const events: RunStreamEvent[] = [];
  for await (const batch of readRunStream(options)) events.push(...batch);
  return events;
}

test("run stream decodes a split UTF-8 frame and resumes from the last accepted id", async () => {
  const first = encode(frame(20, "text", { text: "Grüße", sequence: 14 }));
  const split = first.findIndex(byte => byte === 0xc3) + 1;
  const after: number[] = [];
  const waits: number[] = [];
  const signal = new AbortController().signal;
  const events = await collect({
    response: response(first.slice(0, split), first.slice(split), encode("id: 21\ndata: {")),
    signal,
    wait: async delay => { waits.push(delay); },
    reconnect: async (cursor, reconnectSignal) => {
      assert.equal(reconnectSignal, signal);
      after.push(cursor);
      return response(
        encode(frame(20, "text", { text: "duplicate" })),
        encode("id: 21\nevent: text\ndata: {malformed}\n\n"),
        encode(frame(21, "text", { text: "!" }) + frame(22, "done", {})),
      );
    },
  });
  assert.deepEqual(after, [20]);
  assert.deepEqual(waits, [250]);
  assert.deepEqual(events, [
    { event: "text", sequence: 14, payload: { text: "Grüße", sequence: 14 } },
    { event: "text", sequence: 21, payload: { text: "!" } },
    { event: "done", sequence: 22, payload: {} },
  ]);
});

test("run stream keeps the original retry ceiling and surfaces the last transport error", async () => {
  const waits: number[] = [];
  await assert.rejects(collect({
    response: response(),
    signal: new AbortController().signal,
    reconnect: async () => new Response(null, { status: 503 }),
    wait: async delay => { waits.push(delay); },
  }), /Stream reconnect failed \(HTTP 503\)/);
  assert.deepEqual(waits, [250, 500, 1000, 2000, 2000, 2000]);
});

test("run stream does not reconnect on terminal EOF or on an already aborted run", async () => {
  const controller = new AbortController();
  const reconnect = async () => { throw Error("Unexpected reconnect"); };
  assert.deepEqual(await collect({
    response: response(encode(frame(1, "error", { message: "Failed" }))),
    signal: controller.signal,
    reconnect,
  }), [{ event: "error", sequence: 1, payload: { message: "Failed" } }]);
  controller.abort();
  assert.deepEqual(await collect({ response: response(), signal: controller.signal, reconnect }), []);
});
