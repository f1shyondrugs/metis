import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

export function claudeFastPromptGate(text: string) {
  let finish!: (allowed: boolean) => void;
  const decision = new Promise<boolean>(resolve => { finish = resolve; });
  async function* messages(): AsyncGenerator<SDKUserMessage> {
    if (await decision) yield {
      type: "user", message: { role: "user", content: text },
      parent_tool_use_id: null, session_id: "",
    };
  }
  return { messages: messages(), release: () => finish(true), close: () => finish(false) };
}

export async function waitForClaudeFastReady(
  initialize: Promise<unknown>,
  signal: AbortSignal,
  timeoutMs = 12_000,
) {
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(timeoutMs);
  const stop = AbortSignal.any([signal, timeout]);
  let aborted!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    aborted = () => reject(signal.aborted ? signal.reason :
      new Error("Claude Code did not confirm Fast Mode in time. No prompt was sent."));
    stop.addEventListener("abort", aborted, { once: true });
  });
  try {
    const reply = await Promise.race([initialize, cancelled]) as { fast_mode_state?: unknown; fast_mode_disabled_reason?: unknown } | null;
    signal.throwIfAborted();
    if (reply?.fast_mode_state !== "on" || reply.fast_mode_disabled_reason !== undefined) {
      throw new Error("Claude Code did not activate Fast Mode for this session. No prompt was sent. Choose Standard speed.");
    }
  } finally { stop.removeEventListener("abort", aborted); }
}
