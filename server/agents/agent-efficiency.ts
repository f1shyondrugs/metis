import { createHash } from "node:crypto";
import type { StepResult, ToolSet } from "ai";

export function toolCycleSignature(calls: Iterable<readonly [string, unknown, unknown]>): string {
  const serialized = Array.from(calls, call => JSON.stringify(call)).sort();
  return createHash("sha256").update(JSON.stringify(serialized)).digest("hex");
}

// A progressing run may use any number of steps. A consecutive replay of the
// same inputs and unchanged outputs is a loop, not progress.
export function createAiSdkStepGuard() {
  let lastSignature: string | undefined;
  let consecutive = 0;
  return (steps: readonly StepResult<ToolSet>[]) => {
    const prior = steps.at(-1);
    if (!prior?.toolCalls.length) {
      lastSignature = undefined;
      consecutive = 0;
      return;
    }
    const outputs = new Map(prior.toolResults.map(result => [result.toolCallId, result.output]));
    const signature = toolCycleSignature(prior.toolCalls.map(call => [
      call.toolName, call.input, outputs.get(call.toolCallId),
    ] as const));
    consecutive = signature === lastSignature ? consecutive + 1 : 1;
    lastSignature = signature;
    if (consecutive >= 3) {
      throw new Error("Provider agent loop stopped: repeated_tool_call.");
    }
  };
}

export type LoopObservation = {
  signature: string;
  progressed: boolean;
  failed: boolean;
};

export class LoopGuard {
  private readonly seen = new Map<string, number>();
  private failures = 0;
  private noProgress = 0;

  observe(input: LoopObservation) {
    const signature = input.signature.trim().slice(0, 500);
    const repeats = signature ? (this.seen.get(signature) || 0) + 1 : 0;
    if (signature) this.seen.set(signature, repeats);
    if (input.failed) this.failures += 1;
    if (input.progressed) this.noProgress = 0;
    else this.noProgress += 1;
    return {
      repeats,
      failures: this.failures,
      noProgress: this.noProgress,
      shouldStop: repeats >= 3 || this.failures >= 4 || this.noProgress >= 6,
      reason: repeats >= 3
        ? "repeated_tool_call"
        : this.failures >= 4
          ? "repeated_failures"
          : this.noProgress >= 6
            ? "no_progress"
            : null,
    };
  }
}
