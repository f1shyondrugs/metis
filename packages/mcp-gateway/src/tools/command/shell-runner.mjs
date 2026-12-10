import { randomBytes } from "node:crypto";
import { toolExecutionEnv } from "../../dispatch/execution-env.mjs";
import { resourceScopePlan, signalResourceScope } from "../../dispatch/resource-scope.mjs";
import { spawn } from "node:child_process";
import path from "node:path";
import { captureCommandOutput } from "../../dispatch/command-output.mjs";
import { usesMappedLinuxFileAccess } from "../../../../../shared/contracts/os-file-access.mjs";
import { currentIdentity, isHostAdminContext, currentExecution, psEncoded, clampTimeout, targetInfo, psq, currentWorkspace, isInsideWorkspace, q } from "../../dispatch/execution-context.mjs";
import { MAX_OUTPUT_BYTES, HOSTS } from "../../dispatch/runtime-config.mjs";

export function runSpawn(cmd, args, timeoutSec, input = "", cwd = undefined, env = undefined, outputLimit = MAX_OUTPUT_BYTES) {
  return new Promise((resolve) => {
    const started = Date.now();
    const output = captureCommandOutput(outputLimit);
    const identity = currentIdentity();
    if (process.env.METIS_VAULT_ADMIN_SOCKET || process.env.METIS_VAULT_RUNTIME_SOCKET) {
      // Fail closed before any launcher/native shell can inherit service rights.
      // A root gateway must use a reviewed launcher that clears supplementary
      // groups/capabilities; the existing development launcher is not that proof.
      if (!identity || identity.uid === 0 || identity.uid !== process.getuid?.() ||
          process.env.METIS_DEVELOPMENT_EXEC || isHostAdminContext(currentExecution().context)) {
        return resolve({stdout:"",stderr:"Vault deployment requires an isolated tool gateway identity",exit_code:1,duration_ms:Date.now()-started,truncated:false});
      }
    }
    // A Metis promotion alone must not export service credentials to an isolated UID.
    const spawnEnv = toolExecutionEnv(env || process.env, identity,
      identity?.uid === 0 && isHostAdminContext(currentExecution().context));
    const spawnOpts = {
      stdio: ["pipe", "pipe", "pipe"],
      cwd,
      env: spawnEnv,
    };
    if (process.getuid?.() === 0 && identity?.uid > 0) {
      spawnOpts.uid = identity.uid;
      spawnOpts.gid = identity.gid;
    }
    // Local development commands enter a root-owned filesystem/PID sandbox.
    // The launcher clears all inherited deployment and provider credentials.
    const launcher = process.env.METIS_DEVELOPMENT_EXEC;
    const plan = resourceScopePlan(launcher || cmd, launcher ? [cmd, ...args] : args,
      launcher ? { ...spawnOpts, cwd: "/srv/metis/dev" } : spawnOpts, timeoutSec);
    const child = spawn(plan.command, plan.args, plan.options);
    let forceKill;
    const timer = setTimeout(() => {
      signalResourceScope(plan, "SIGTERM");
      child.kill("SIGTERM");
      forceKill = setTimeout(() => {
        signalResourceScope(plan, "SIGKILL");
        child.kill("SIGKILL");
      }, 1500);
      forceKill.unref();
    }, timeoutSec * 1000);
    // Decode across chunk boundaries; snapshots must retain exact UTF-8 text.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (data) => output.append("stdout", data));
    child.stderr.on("data", (data) => output.append("stderr", data));
    child.on("error", (err) => {
      clearTimeout(timer);
      output.append("stderr", err.message);
      resolve({ ...output.result(), exit_code: -1, duration_ms: Date.now() - started });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(forceKill);
      signalResourceScope(plan, "SIGKILL"); // Reap detached descendants from this invocation only.
      resolve({ ...output.result(), exit_code: code ?? -1, signal, duration_ms: Date.now() - started });
    });
    child.stdin.on("error", () => {}); // Startup rejection/timeout can close the pipe before input is written.
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

export async function runWindowsPowerShell(script, timeout = 60) {
  return runSpawn(
    "ssh",
    [
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=no",
      "-o", "ConnectTimeout=8",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=2",
      `${HOSTS.pc.user}@${HOSTS.pc.host}`,
      "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", psEncoded(script),
    ],
    clampTimeout(timeout, 3600) + 15,
  );
}

export async function runShell({ target = "server", command, timeout = 60, cwd, sudo = false }) {
  const t = targetInfo(target);
  const timeoutSec = clampTimeout(timeout, 3600);
  if (!command || typeof command !== "string") throw new Error("command is required");
  if (t.os === "windows") {
    const dir = cwd || t.home;
    const script = `$ErrorActionPreference='Continue'; Set-Location -LiteralPath ${psq(dir)}; ${command}`;
    return runWindowsPowerShell(script, timeoutSec);
  }
  const identity = currentIdentity();
  const workspace = currentWorkspace();
  const workingDir =
    target === "server" && t.mode === "local"
      ? path.resolve(workspace || t.home, cwd || ".")
      : cwd || (target === "server" ? workspace : "") || t.home;
  if (target === "server" && workspace &&
      !(t.mode === "local" && usesMappedLinuxFileAccess(identity)) &&
      !isInsideWorkspace(workspace, workingDir)) {
    throw new Error("Path must be inside the agent workspace.");
  }
  if (target === "server" && !identity &&
      (process.getuid?.() === 0 || currentExecution().context.userId)) {
    throw new Error("Local shell tools require a non-root OS user mapping.");
  }
  const inner = `cd -- ${q(workingDir)} && ${command}`;
  const allowSudo = sudo && !(identity && identity.uid > 0);
  const finalCmd = allowSudo ? `sudo -n bash -lc ${q(inner)}` : inner;
  if (t.mode === "local") return runSpawn("bash", ["-lc", finalCmd], timeoutSec);
  return runSpawn(
    "ssh",
    [
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=no",
      "-o", "ConnectTimeout=8",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=2",
      `${t.user}@${t.host}`,
      finalCmd,
    ],
    timeoutSec + 15,
  );
}

export async function runWindowsJob(job, waitSeconds = undefined) {
  const id = `job-${Date.now()}-${randomBytes(4).toString("hex")}`;
  const payload = Buffer.from(JSON.stringify(job), "utf8").toString("base64");
  const pcHome = HOSTS.pc.home;
  const base = `${pcHome}\\.metis-ai-mcp-runner`;
  const jobPath = `${base}\\jobs\\${id}.json`;
  const resultPath = `${base}\\results\\${id}.json`;
  const write = await runWindowsPowerShell(
    `[IO.File]::WriteAllBytes(${psq(jobPath)},[Convert]::FromBase64String(${psq(payload)})); 'QUEUED'`,
    30,
  );
  if (write.exit_code !== 0) throw new Error(`Unable to queue Windows desktop job: ${write.stderr || write.stdout}`);
  const wait = clampTimeout(waitSeconds || (Number(job.timeout || 600) + 30), 3700);
  const poll = await runWindowsPowerShell(
    `$deadline=(Get-Date).AddSeconds(${wait}); while((Get-Date)-lt $deadline -and -not (Test-Path -LiteralPath ${psq(resultPath)})){Start-Sleep -Milliseconds 350}; if(Test-Path -LiteralPath ${psq(resultPath)}){Get-Content -Raw -LiteralPath ${psq(resultPath)}; Remove-Item -Force -LiteralPath ${psq(resultPath)}}else{Write-Error 'Desktop runner timeout'; exit 124}`,
    wait + 10,
  );
  if (poll.exit_code !== 0) throw new Error(`Windows desktop job failed to return: ${poll.stderr || poll.stdout}`);
  try {
    return JSON.parse(poll.stdout.trim());
  } catch {
    return { ok: false, error: "Invalid runner response", raw: poll.stdout, stderr: poll.stderr };
  }
}
