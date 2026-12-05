// Resource ceiling for one AI SDK turn, independent of the prompt or model.
// Matches the highest effective ceiling formerly used by the task router.
export const AI_SDK_TURN_STEP_CEILING = 24;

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
