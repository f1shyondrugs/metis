/** Start telemetry with the app, including when no monitor tab has ever opened. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startServerMetrics } = await import("./server/runtime/server-metrics");
    await startServerMetrics();
    const { startProtectedQuestionRenewal } = await import("./server/auth/active-protected-question");
    startProtectedQuestionRenewal();
  }
}
