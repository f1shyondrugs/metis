// Host system, command, verification and service tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { normalizeClaims, evaluateClaim, recordVerified, ledgerSummary, compactReport } from "../dispatch/work-ledger.mjs";
import { ROOT } from "../dispatch/runtime-config.mjs";
import { q } from "../dispatch/execution-context.mjs";
import { assertSharedBrowserCommand } from "../policy/capability-policy.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { runShell } from "./command/shell-runner.mjs";

async function handle_system_info(args, ctx) {
  if (args.target === "pc") {
    return asText(await runShell({ target: "pc", timeout: 30, command: `whoami; hostname; Get-ComputerInfo | Select-Object WindowsProductName,WindowsVersion,OsBuildNumber,CsTotalPhysicalMemory,CsProcessors | ConvertTo-Json -Depth 4; Get-PSDrive C | Select-Object Used,Free | ConvertTo-Json` }));
  }
  return asText(await runShell({ target: args.target, timeout: 30, command: `echo '---IDENTITY---'; hostname; whoami; echo '---OS---'; . /etc/os-release 2>/dev/null && echo "$PRETTY_NAME" || uname -a; echo '---UPTIME---'; uptime; echo '---MEMORY---'; free -h; echo '---DISK---'; df -h /; echo '---CPU---'; nproc; grep -m1 'model name' /proc/cpuinfo || true` }));
}

async function handle_execute_command(args, ctx) {
  const { context } = ctx;
  await assertSharedBrowserCommand(args, context);
  return asText(await runShell(args));
}

async function handle_verify_work(args, ctx) {
  const { context } = ctx;
  const { claims, errors } = normalizeClaims(args.claims);
  if (errors.length) throw new Error("Invalid claims: " + errors.join("; "));
  if (!claims.length) throw new Error("verify_work requires at least one claim");
  const results = [];
  for (const claim of claims) {
    let result;
    try {
      result = await runShell({
        target: claim.target,
        command: claim.command,
        timeout: claim.timeout,
        cwd: undefined,
      });
    } catch (error) {
      result = { ok: false, exitCode: null, stdout: "", stderr: String(error?.message || error) };
    }
    results.push(evaluateClaim(claim, result));
  }
  recordVerified(undefined, context, results);
  return asText({ ...compactReport(results), results });
}

async function handle_ledger_review(args, ctx) {
  const { context } = ctx;
  return asText(ledgerSummary(context));
}

async function handle_audio_fingerprint(args, ctx) {
  const action = String(args.action || "").trim();
  const script = path.join(ROOT, "scripts", "audio-fingerprint.py");
  if (!["match", "ingest", "stats"].includes(action)) {
    throw new Error("action must be match, ingest, or stats");
  }
  let audio = typeof args.audio === "string" ? args.audio.trim() : "";
  if (action !== "stats" && !audio) throw new Error("audio is required for match/ingest");
  let audioArg = audio;
  let cleanupUrl = null;
  if (/^https?:\/\//i.test(audio)) {
    const stamp = Date.now();
    const tempPath = path.join(os.tmpdir(), `metis-fp-${stamp}-${path.basename(new URL(audio).pathname) || "audio"}`);
    const response = await fetch(audio, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Failed to download audio (${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 50 * 1024 * 1024) throw new Error("Audio exceeds 50MB limit");
    await fs.writeFile(tempPath, bytes);
    audioArg = tempPath;
    cleanupUrl = tempPath;
  }
  try {
    const commandParts = ["python3", JSON.stringify(script)];
    commandParts.push(action);
    if (audioArg) commandParts.push(JSON.stringify(audioArg));
    if (action === "ingest") {
      if (!args.title) throw new Error("title is required for ingest");
      commandParts.push("--title", JSON.stringify(String(args.title).slice(0, 200)));
      if (args.artist) commandParts.push("--artist", JSON.stringify(String(args.artist).slice(0, 200)));
      if (args.source) commandParts.push("--source", JSON.stringify(String(args.source).slice(0, 500)));
    }
    const shellResult = await runShell({
      target: "server",
      command: commandParts.join(" "),
      timeout: 240,
    });
    // runShell returns text; the script emits one JSON line per outcome
    const textOut = `${shellResult.stdout || ""}\n${shellResult.stderr || ""}`.trim();
    let payload = null;
    for (const line of textOut.split("\n").reverse()) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try { payload = JSON.parse(trimmed); break; } catch { /* keep scanning */ }
    }
    if (!payload) throw new Error(`fingerprint script failed: ${textOut.slice(0, 400)}`);
    if (payload.ok === false) throw new Error(payload.error || "fingerprint operation failed");
    return asText(payload);
  } finally {
    if (cleanupUrl) await fs.rm(cleanupUrl, { force: true }).catch(() => {});
  }
}

async function handle_docker_ps(args, ctx) {
  return asText(await runShell({ target: args.target, timeout: 30, command: `docker ps ${args.all === false ? "" : "-a"}` }));
}

async function handle_service_control(args, ctx) {
  if (args.target === "pc") throw new Error("service_control is for Linux systemd devices");
  const prefix = args.user_service ? "systemctl --user" : "sudo -n systemctl";
  const readPrefix = args.user_service ? "systemctl --user" : "systemctl";
  let command;
  if (args.action === "status") command = `${readPrefix} status ${q(args.service)} --no-pager -l`;
  else if (args.action === "logs") command = `journalctl ${args.user_service ? "--user " : ""}-u ${q(args.service)} -n ${Math.max(10, Math.min(Number(args.lines || 150), 2000))} --no-pager`;
  else command = `${prefix} ${args.action} ${q(args.service)} && ${readPrefix} status ${q(args.service)} --no-pager -l`;
  return asText(await runShell({ target: args.target, timeout: 120, command }));
}

export const hostSystemHandlers = {
  system_info: handle_system_info,
  execute_command: handle_execute_command,
  verify_work: handle_verify_work,
  ledger_review: handle_ledger_review,
  audio_fingerprint: handle_audio_fingerprint,
  docker_ps: handle_docker_ps,
  service_control: handle_service_control,
};
