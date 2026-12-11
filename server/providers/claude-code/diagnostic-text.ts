// Diagnostic text may come from child processes, kernels or registries. Strip anything that could carry a
// secret or terminal control sequence before it reaches logs or the operator-facing readiness report.
export function sanitizeDiagnostic(raw: unknown, max = 300): string {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : "";
  const clean = text
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]")
    .replace(/\s{2,}/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
