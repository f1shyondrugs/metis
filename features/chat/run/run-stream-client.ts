export type RunStreamEvent = {
  event: string;
  payload: Record<string, unknown>;
  sequence: number;
};

type RunStreamOptions = {
  response: Response;
  signal: AbortSignal;
  reconnect?: (after: number, signal: AbortSignal) => Promise<Response>;
  onReconnect?: () => void;
  wait?: (milliseconds: number) => Promise<unknown>;
};

const MAX_RECONNECT_ATTEMPTS = 6;
const waitForReconnect = (milliseconds: number) =>
  new Promise<void>(resolve => setTimeout(resolve, milliseconds));

/** Owns framing and the replay cursor; the caller owns chat and message state. */
export async function* readRunStream({
  response, signal, reconnect, onReconnect, wait = waitForReconnect,
}: RunStreamOptions): AsyncGenerator<Iterable<RunStreamEvent>> {
  const initialReader = response.body?.getReader();
  if (!initialReader) throw new Error("No response body");
  let reader = initialReader;
  let decoder = new TextDecoder();
  let buffer = "";
  let lastEventId = 0;
  let terminalEventSeen = false;
  let reconnectAttempts = 0;

  async function reconnectStream() {
    if (!reconnect || signal.aborted) return false;
    while (reconnectAttempts < MAX_RECONNECT_ATTEMPTS && !signal.aborted) {
      reconnectAttempts += 1;
      onReconnect?.();
      await wait(Math.min(2_000, 250 * (2 ** (reconnectAttempts - 1))));
      try {
        const next = await reconnect(lastEventId, signal);
        if (!next.ok) throw new Error(`Stream reconnect failed (HTTP ${next.status})`);
        const nextReader = next.body?.getReader();
        if (!nextReader) throw new Error("No response body while reconnecting");
        reader = nextReader;
        decoder = new TextDecoder();
        buffer = "";
        return true;
      } catch (error) {
        if ((error as Error).name === "AbortError" || reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) throw error;
      }
    }
    return false;
  }

  while (true) {
    let readResult: ReadableStreamReadResult<Uint8Array>;
    try {
      readResult = await reader.read();
    } catch (error) {
      if (await reconnectStream()) continue;
      throw error;
    }
    const { done, value } = readResult;
    if (done) {
      if (!terminalEventSeen && await reconnectStream()) continue;
      break;
    }
    reconnectAttempts = 0;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() || "";
    yield parseFrames(chunks);
  }

  function* parseFrames(chunks: string[]): Iterable<RunStreamEvent> {
    for (const chunk of chunks) {
      let event = "message";
      let eventId = 0;
      let data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("id:")) {
          const parsed = Number(line.slice(3).trim());
          if (Number.isFinite(parsed) && parsed > 0) eventId = parsed;
        }
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(data) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (eventId > 0) {
        if (eventId <= lastEventId) continue;
        lastEventId = eventId;
      }
      const sequence = typeof payload.sequence === "number" ? payload.sequence : eventId;
      if (event === "done" || event === "error") terminalEventSeen = true;
      yield { event, payload, sequence };
    }
  }
}
