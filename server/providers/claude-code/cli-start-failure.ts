// Pure classifier for "the Claude CLI (or its runtime bridge) could not start" evidence. It only looks at
// data that was already observed (exit code, signal, spawn error code, a short stderr excerpt) and never
// starts anything itself, so it is safe to use from the readiness report and from other diagnostics.
import { sanitizeDiagnostic } from "./diagnostic-text";

export type CliStartFailureCause =
  | "illegal-instruction"
  | "memory-fault"
  | "abort"
  | "page-size"
  | "wrong-executable-format"
  | "missing-loader"
  | "glibc-too-old"
  | "permission-denied"
  | "not-executable-format"
  | "unknown";

export type CliStartEvidence = {
  code?: number | null;
  signal?: string | null;
  // Spawn error code such as EACCES or ENOEXEC.
  error?: string | null;
  stderr?: string | null;
  // Kernel page size in bytes when known (`getconf PAGESIZE`).
  pageSize?: number | null;
};

export type CliStartFailure = { cause: CliStartFailureCause; summary: string; hint: string };

export const PAGE_SIZE_HINT =
  "On a Raspberry Pi 5 with 16 KiB kernel pages, add `kernel=kernel8.img` to /boot/firmware/config.txt and reboot to use the 4 KiB kernel " +
  "(see the Raspberry Pi section of docs/PLATFORM-SUPPORT.md).";

const GENERIC_HINT =
  "Run the CLI manually as the Metis service account to see the full error, and install the build that matches this host.";

const SIGNALS = new Set(["SIGILL", "SIGSEGV", "SIGBUS", "SIGABRT"]);

function withPageSize(base: string, evidence: CliStartEvidence): string {
  return evidence.pageSize === 16384 ? `${base} ${PAGE_SIZE_HINT}` : base;
}

// Returns null when there is no failure evidence at all.
export function classifyCliStartFailure(evidence: CliStartEvidence): CliStartFailure | null {
  const text = sanitizeDiagnostic(evidence.stderr ?? "", 400);
  const lower = text.toLowerCase();
  const signal = evidence.signal && SIGNALS.has(evidence.signal) ? evidence.signal : null;

  if (/elf load command (address|offset)[^.]*not page-?aligned/.test(lower) || /unsupported system page size/.test(lower)) {
    return {
      cause: "page-size",
      summary: "The CLI binary does not support this kernel's memory page size",
      hint: withPageSize("Use a kernel whose page size the CLI supports (4 KiB).", { ...evidence, pageSize: evidence.pageSize ?? 16384 }),
    };
  }
  if (/cannot execute binary file/.test(lower) || evidence.error === "ENOEXEC") {
    return {
      cause: evidence.error === "ENOEXEC" ? "not-executable-format" : "wrong-executable-format",
      summary: "The CLI is not an executable for this CPU or userland (wrong architecture or format)",
      hint: "Install the CLI build that matches this host (x86_64 or aarch64 with a 64-bit userland). See the Platform support section of docs/CLAUDE-CODE-CLI.md.",
    };
  }
  if (/required file not found/.test(lower) || (/no such file or directory/.test(lower) && /ld-linux|ld-musl/.test(lower))) {
    return {
      cause: "missing-loader",
      summary: "The program loader for this binary is missing (typically a 32-bit userland on a 64-bit kernel)",
      hint: "Install a 64-bit (arm64) Raspberry Pi OS image or the matching 64-bit libc. See the Raspberry Pi section of docs/PLATFORM-SUPPORT.md.",
    };
  }
  if (/glibc_[0-9][0-9.]*['"`]?\s+not found/.test(lower)) {
    return {
      cause: "glibc-too-old",
      summary: "The installed glibc is older than the CLI requires",
      hint: "Use a distribution with a newer glibc, for example Debian 12 (bookworm) or Ubuntu 22.04 or later.",
    };
  }
  if (evidence.error === "EACCES") {
    return {
      cause: "permission-denied",
      summary: "The CLI is not executable by the Metis service account",
      hint: "Check that the file is executable and that its directory is searchable: `sudo chmod 755 <path to claude>`.",
    };
  }
  if (signal === "SIGILL") {
    return {
      cause: "illegal-instruction",
      summary: "The CLI crashed with an illegal instruction (SIGILL; the CPU lacks a required instruction set)",
      hint: withPageSize(GENERIC_HINT, evidence),
    };
  }
  if (signal === "SIGSEGV" || signal === "SIGBUS") {
    return {
      cause: "memory-fault",
      summary: `The CLI crashed with a memory fault (${signal})`,
      hint: withPageSize(GENERIC_HINT, evidence),
    };
  }
  if (signal === "SIGABRT") {
    return {
      cause: "abort",
      summary: "The CLI aborted itself (SIGABRT)",
      hint: withPageSize(GENERIC_HINT, evidence),
    };
  }
  if (evidence.error || (typeof evidence.code === "number" && evidence.code !== 0) || text) {
    return { cause: "unknown", summary: "The CLI could not start", hint: GENERIC_HINT };
  }
  return null;
}
