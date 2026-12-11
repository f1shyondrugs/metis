import { execFile } from "node:child_process";
import { accessSync, constants, lstatSync, readFileSync, realpathSync, statSync, type Stats } from "node:fs";
import path from "node:path";
import { config } from "@/server/runtime/config";
import { sanitizeDiagnostic } from "./diagnostic-text";
import { preparedClaudeHealth, validPreparedServiceName, type PreparedHealth } from "./prepared-runtime";

/**
 * Read-only "Claude readiness" report for operators.
 *
 * Every probe is fixed and parameterless: no shell, no user-controlled arguments, bounded time and output.
 * The report never contains environment values, tokens or raw child output beyond short sanitized excerpts.
 * Documented in docs/CLAUDE-CODE-CLI.md (Troubleshooting).
 */
export const MIN_CLAUDE_CLI_VERSION = "2.1.268";

export type ReadinessCheck = { id: string; ok: boolean; detail: string; hint?: string; advisory?: boolean };
export type ReadinessMode = "prepared" | "external" | "unsupported";
export type ReadinessReport = { generatedAt: string; mode: ReadinessMode; ready: boolean; checks: ReadinessCheck[] };

export type FileInfo = { kind: "file" | "dir" | "socket" | "other"; uid: number; mode: number; mtimeMs: number };
export type RunResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean; error?: string };

export type ReadinessProbes = {
  platform: string;
  arch: string;
  uid: number | null;
  env: Record<string, string | undefined>;
  now: () => number;
  appRoot: string;
  dataDir: string;
  stat(file: string): FileInfo | null;
  executable(file: string): boolean;
  writable(dir: string): boolean;
  read(file: string): string | null;
  realpath(file: string): string | null;
  run(file: string, args: string[], timeoutMs: number): Promise<RunResult>;
  preparedHealth(): Promise<PreparedHealth>;
  registry(url: string, timeoutMs: number): Promise<{ ok: boolean; detail: string }>;
};

const INSTALL = "sudo bash metis-install.sh --prepare-claude";
const GLIBC_LOADERS = ["/lib64/ld-linux-x86-64.so.2", "/lib/ld-linux-aarch64.so.1",
  "/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2", "/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1"];
const MUSL_LOADERS = ["/lib/ld-musl-x86_64.so.1", "/lib/ld-musl-aarch64.so.1"];
const SANDBOX_ARGS = ["--unshare-user", "--ro-bind", "/", "/", "/bin/true"];

function check(id: string, ok: boolean, detail: string, hint?: string, advisory = false): ReadinessCheck {
  return { id, ok, detail, ...(!ok && hint ? { hint } : {}), ...(advisory ? { advisory: true } : {}) };
}

const skipped = (id: string, because: string) => check(id, false, `Skipped because the ${because} check failed.`, `Fix the ${because} check first.`);

// Only echo operator paths in copyable commands when they are plain; otherwise show a placeholder.
function commandPath(value: string): string {
  return /^[A-Za-z0-9._/+@-]{1,200}$/.test(value) ? value : "<path to claude>";
}

function parseVersion(text: string): [number, number, number] | null {
  const match = /(\d{1,6})\.(\d{1,6})\.(\d{1,6})/.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0) ? -1 : 1;
  return 0;
}

function platformCheck(p: ReadinessProbes): ReadinessCheck {
  return p.platform === "linux"
    ? check("platform", true, "Linux host.")
    : check("platform", false, `Claude Code CLI sign-in is supported on Linux hosts only (this host reports ${sanitizeDiagnostic(p.platform, 20)}).`,
      "Run Metis on a Linux host for Claude Code CLI connections. See the Platform support section of docs/CLAUDE-CODE-CLI.md.");
}

function archCheck(p: ReadinessProbes): ReadinessCheck {
  return p.arch === "x64" || p.arch === "arm64"
    ? check("arch", true, `CPU architecture ${p.arch === "x64" ? "x86_64" : "aarch64"} is supported.`)
    : check("arch", false, `CPU architecture ${sanitizeDiagnostic(p.arch, 20)} has no supported Claude Code CLI build (x86_64 and aarch64 only).`,
      "Use an x86_64 or aarch64 host. See the Platform support section of docs/CLAUDE-CODE-CLI.md.");
}

function libcCheck(p: ReadinessProbes): ReadinessCheck {
  const musl = MUSL_LOADERS.some((file) => p.stat(file));
  const glibc = GLIBC_LOADERS.some((file) => p.stat(file));
  return musl && !glibc
    ? check("libc", false, "This host uses musl libc (for example Alpine); the supported Claude Code CLI build needs glibc.",
      "Use a glibc distribution such as Debian or Ubuntu. See the Platform support section of docs/CLAUDE-CODE-CLI.md.")
    : check("libc", true, glibc ? "glibc detected." : "No musl-only system detected.");
}

function bwrapCheck(p: ReadinessProbes): ReadinessCheck {
  return p.executable("/usr/bin/bwrap")
    ? check("bwrap", true, "Bubblewrap found at /usr/bin/bwrap.")
    : check("bwrap", false, "Bubblewrap is not installed at /usr/bin/bwrap (or is not executable).",
      "Install it, for example `sudo apt-get install -y bubblewrap` (Debian/Ubuntu) or `sudo dnf install -y bubblewrap`, then run this check again.");
}

function sysctl(p: ReadinessProbes, file: string): string {
  const value = p.read(file);
  return value === null ? "n/a" : sanitizeDiagnostic(value.trim(), 12) || "n/a";
}

async function usernsCheck(p: ReadinessProbes, advisory: boolean): Promise<ReadinessCheck> {
  const run = await p.run("/usr/bin/bwrap", SANDBOX_ARGS, 5000);
  const asRoot = p.uid === 0 ? " (checked as root; unprivileged accounts can be stricter)" : "";
  if (!run.timedOut && run.code === 0) return check("userns", true, `Bubblewrap can create a sandbox${asRoot}.`);
  const max = sysctl(p, "/proc/sys/user/max_user_namespaces");
  const restricted = sysctl(p, "/proc/sys/kernel/apparmor_restrict_unprivileged_userns");
  const cause = run.timedOut ? "the smoke test timed out" : run.error ? `it could not start (${sanitizeDiagnostic(run.error, 40)})` : sanitizeDiagnostic(run.stderr, 200) || `exit code ${run.code}`;
  const detail = `The Bubblewrap smoke test failed: ${cause}. user.max_user_namespaces=${max}, kernel.apparmor_restrict_unprivileged_userns=${restricted}.`;
  const hint = restricted === "1"
    ? `This kernel restricts unprivileged user namespaces (Ubuntu 24.04 AppArmor). Run \`${INSTALL}\` (installs an AppArmor profile for Bubblewrap) or set \`sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0\`.`
    : max === "0"
      ? "User namespaces are disabled. Run `sudo sysctl user.max_user_namespaces=15000` and persist it in /etc/sysctl.d."
      : "Bubblewrap cannot create user namespaces here. Containers (LXC, Docker, WSL1) need nested user namespaces enabled; otherwise use a VM or bare-metal host.";
  return check("userns", false, detail, hint, advisory);
}

function dataDirCheck(p: ReadinessProbes): ReadinessCheck {
  const dir = sanitizeDiagnostic(p.dataDir, 120);
  return p.writable(p.dataDir)
    ? check("data-dir", true, `Metis data directory ${dir} is writable.`)
    : check("data-dir", false, `Metis data directory ${dir} is not writable by this account${p.uid === null ? "" : ` (uid ${p.uid})`}.`,
      "Make the directory writable for the account that runs Metis (check owner and mode; on SELinux hosts also check `ls -Z`).");
}

function clockCheck(p: ReadinessProbes): ReadinessCheck | null {
  const reference = p.stat(path.join(p.appRoot, "package.json"));
  if (!reference) return null;
  const now = p.now();
  return now < reference.mtimeMs - 86_400_000
    ? check("clock", false, `The system clock (${new Date(now).toISOString()}) is earlier than this Metis build, so certificates and sign-in invitations may be rejected.`,
      "Check `timedatectl status` and enable time sync with `sudo timedatectl set-ntp true`.")
    : check("clock", true, "System clock is plausible.");
}

function healthHint(cause: Extract<PreparedHealth, { ok: false }>["cause"], service: string): string {
  const units = `\`systemctl status metis-claude-${service}.socket\` and \`journalctl -u 'metis-claude-${service}@*' -n 50\``;
  switch (cause) {
    case "spawn-failed": return "Install python3 at /usr/bin/python3, then run this check again.";
    case "timeout": return `The runtime did not answer in time. Inspect ${units}.`;
    case "bridge-failed": return `The runtime helper failed. Inspect ${units}, then re-provision with \`${INSTALL}\`.`;
    case "not-selected": return "A Claude CLI path or sign-in portal variable is set, so the prepared runtime is not selected. Unset it or follow the external-CLI checks.";
    case "invalid-service-name": return "Fix AI_CHAT_SERVICE_NAME (see the service-name check).";
    default: return `The runtime answered unexpectedly. Re-provision with \`${INSTALL}\`.`;
  }
}

async function preparedChecks(p: ReadinessProbes, out: ReadinessCheck[]) {
  const service = validPreparedServiceName(p.env.AI_CHAT_SERVICE_NAME);
  out.push(service
    ? check("service-name", true, `Runtime service name is ${service}.`)
    : check("service-name", false, `AI_CHAT_SERVICE_NAME (${sanitizeDiagnostic(p.env.AI_CHAT_SERVICE_NAME ?? "", 60) || "empty"}) is not a valid service name.`,
      "Use letters, digits, '_' and '-' (up to 63 characters), identical to the --service-name used with metis-install.sh --prepare-claude."));

  const systemd = p.stat("/run/systemd/system")?.kind === "dir" && p.executable("/usr/bin/systemctl");
  out.push(systemd ? check("systemd", true, "systemd is running.")
    : check("systemd", false, "systemd is not running as init (/run/systemd/system or /usr/bin/systemctl is missing).",
      "The prepared Claude runtime needs systemd. Containers and WSL1 without systemd are not supported."));

  out.push(bwrapCheck(p));
  const bwrapOk = out[out.length - 1].ok;
  const userns = bwrapOk ? await usernsCheck(p, true) : skipped("userns", "bwrap");
  out.push(userns);

  const python = p.executable("/usr/bin/python3");
  out.push(python ? check("python3", true, "Python 3 found at /usr/bin/python3.")
    : check("python3", false, "Python 3 is missing at /usr/bin/python3.",
      "Install it, for example `sudo apt-get install -y python3` or `sudo dnf install -y python3`."));
  const curl = p.executable("/usr/bin/curl");
  out.push(curl ? check("curl", true, "curl found at /usr/bin/curl.")
    : check("curl", false, "curl is missing at /usr/bin/curl (the installer needs it to fetch the CLI).",
      "Install it, for example `sudo apt-get install -y curl` or `sudo dnf install -y curl`."));

  let bridgeOk = false;
  let socketOk = false;
  if (!service) {
    out.push(skipped("bridge", "service-name"), skipped("socket", "service-name"), skipped("health", "service-name"));
  } else {
    const bridge = `/usr/local/lib/metis-claude-native/${service}/bridge.py`;
    bridgeOk = p.stat(bridge)?.kind === "file";
    out.push(bridgeOk ? check("bridge", true, "Runtime helper is installed.")
      : check("bridge", false, `The runtime helper ${bridge} is missing.`,
        `Run \`${INSTALL}\` (add \`--service-name ${service}\` if your service uses a custom name). Servers updated before this runtime existed need this once.`));

    const socket = `/run/metis-claude-${service}/control.sock`;
    const info = p.stat(socket);
    const wrongOwner = info !== null && p.uid !== null && p.uid !== 0 && info.uid !== p.uid;
    socketOk = info?.kind === "socket" && !wrongOwner && (info.mode & 0o077) === 0;
    out.push(socketOk ? check("socket", true, "Control socket exists with private permissions.")
      : !info ? check("socket", false, `The control socket ${socket} is missing.`,
        `The runtime is not prepared or not started (also happens after an update with an old runner). Run \`${INSTALL}\` and check \`systemctl status metis-claude-${service}.socket\`.`)
      : info.kind !== "socket" ? check("socket", false, `${socket} exists but is not a socket.`, `Re-provision with \`${INSTALL}\`.`)
      : wrongOwner ? check("socket", false, `The control socket is owned by uid ${info.uid}, but Metis runs as uid ${p.uid}.`,
        `Re-provision with \`${INSTALL}\` while logged in as the account that runs Metis, with matching --service-name.`)
      : check("socket", false, `The control socket has mode ${(info.mode & 0o777).toString(8)}; it must not be accessible to group or others.`,
        `Re-provision with \`${INSTALL}\`.`));

    if (!python || !bridgeOk || !socketOk) {
      out.push(skipped("health", !python ? "python3" : !bridgeOk ? "bridge" : "socket"));
    } else {
      const result = await p.preparedHealth();
      const extra = !result.ok && result.stderr ? ` Runtime said: ${sanitizeDiagnostic(result.stderr, 200)}` : "";
      out.push(result.ok
        ? check("health", true, "The control socket answered and the sandboxed Claude CLI started.")
        : check("health", false, `${sanitizeDiagnostic(result.detail, 200)}${extra}`, healthHint(result.cause, service)));
      // A passing health probe proves the sandbox works for the runtime account, whatever this account's smoke test says.
      if (result.ok && !userns.ok) userns.advisory = true;
    }
  }

  out.push(dataDirCheck(p));

  const registryFile = p.read(path.join(p.appRoot, "scripts", "claude-native-registry.txt"));
  const registry = registryFile?.split(/\r?\n/, 1)[0]?.trim();
  if (registry) {
    let url: URL | null = null;
    try { url = new URL(registry); } catch { /* reported below */ }
    if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
      out.push(check("registry", false, "The bundled package registry setting is not a plain HTTPS URL.", "Rebuild the package or pass --registry to the installer.", true));
    } else {
      const reachable = await p.registry(url.href, 3000);
      out.push(check("registry", reachable.ok, reachable.ok ? `Package registry ${url.origin} is reachable.` : `Package registry ${url.origin} is not reachable: ${sanitizeDiagnostic(reachable.detail, 120)}.`,
        `The installer downloads the CLI from this registry. Check DNS, proxy and firewall settings, or pass \`--registry <mirror>\` to ${INSTALL}.`, true));
    }
  }
}

function checkCliPath(p: ReadinessProbes): { check: ReadinessCheck; executable?: string } {
  const configured = p.env.METIS_CLAUDE_CODE_CLI?.trim();
  const hint = "Set METIS_CLAUDE_CODE_CLI to the absolute path of Anthropic's `claude` executable inside a root-owned directory under /usr, then restart Metis.";
  if (!configured) return { check: check("cli-path", false, "METIS_CLAUDE_CODE_CLI is not set.", hint) };
  if (!path.isAbsolute(configured)) return { check: check("cli-path", false, "METIS_CLAUDE_CODE_CLI must be an absolute path.", hint) };
  const real = p.realpath(configured);
  if (!real) return { check: check("cli-path", false, "The path in METIS_CLAUDE_CODE_CLI does not exist or cannot be resolved.", hint) };
  const shown = commandPath(real);
  const info = p.stat(real);
  if (!real.startsWith("/usr/")) return { check: check("cli-path", false, "The Claude CLI resolves outside /usr; only trusted system directories are accepted.", hint) };
  if (!info || info.kind !== "file") return { check: check("cli-path", false, "The Claude CLI path is not a regular file.", hint) };
  if (info.uid !== 0) return { check: check("cli-path", false, `The Claude CLI is owned by uid ${info.uid}; it must be owned by root.`, `Run \`sudo chown root:root ${shown}\`.`) };
  if ((info.mode & 0o022) !== 0) return { check: check("cli-path", false, "The Claude CLI is writable by group or others.", `Run \`sudo chmod go-w ${shown}\`.`) };
  if (!p.executable(real)) return { check: check("cli-path", false, "The Claude CLI is not executable by this account.", `Run \`sudo chmod a+rx ${shown}\`.`) };
  return { check: check("cli-path", true, "The Claude CLI is in a trusted location."), executable: real };
}

async function checkCliVersion(p: ReadinessProbes, executable: string): Promise<ReadinessCheck> {
  const run = await p.run(executable, ["--version"], 8000);
  if (run.timedOut) return check("cli-version", false, "`claude --version` did not finish within 8 seconds.", "Run the CLI manually as the Metis service account to see why it stalls.");
  if (run.error || run.code !== 0) {
    const why = run.error ? sanitizeDiagnostic(run.error, 60) : `exit code ${run.code}${run.stderr ? `: ${sanitizeDiagnostic(run.stderr, 160)}` : ""}`;
    return check("cli-version", false, `The Claude CLI could not run (${why}).`,
      "Wrong architecture or libc (for example musl) is the usual cause; install the build that matches this host.");
  }
  const version = parseVersion(run.stdout);
  if (!version) return check("cli-version", false, "The Claude CLI printed no recognizable version.", "Reinstall Anthropic's executable.");
  const minimum = parseVersion(MIN_CLAUDE_CLI_VERSION)!;
  return compareVersions(version, minimum) < 0
    ? check("cli-version", false, `Claude CLI ${version.join(".")} is older than the documented minimum ${MIN_CLAUDE_CLI_VERSION}.`, "Install a newer Claude Code CLI build at the same path and restart Metis.")
    : check("cli-version", true, `Claude CLI ${version.join(".")} meets the documented minimum ${MIN_CLAUDE_CLI_VERSION}.`);
}

function portalChecks(p: ReadinessProbes, out: ReadinessCheck[]) {
  const url = p.env.METIS_CLAUDE_CLI_SIGN_IN_URL?.trim();
  const socket = p.env.METIS_CLAUDE_CLI_ENROLL_SOCKET?.trim();
  const managed = Boolean(socket);
  let valid = false;
  if (url) {
    try {
      const parsed = new URL(url);
      valid = parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && (!managed || parsed.pathname === "/");
    } catch { /* invalid */ }
  }
  out.push(valid ? check("portal-url", true, "The sign-in portal URL is a valid HTTPS URL.")
    : check("portal-url", false, url ? "METIS_CLAUDE_CLI_SIGN_IN_URL must be an HTTPS URL without credentials, query or fragment (path / only with a managed socket)." : "METIS_CLAUDE_CLI_SIGN_IN_URL is not set.",
      "Set METIS_CLAUDE_CLI_SIGN_IN_URL to the dedicated HTTPS sign-in portal (a separate origin from Metis) and restart Metis."));
  if (!socket) return;
  const normalized = path.isAbsolute(socket) && path.normalize(socket) === socket && socket.startsWith("/run/") && socket.endsWith(".sock");
  const info = normalized ? p.stat(socket) : null;
  out.push(!normalized ? check("portal-socket", false, "METIS_CLAUDE_CLI_ENROLL_SOCKET must be a normalized absolute /run/<name>.sock path.", "Correct the socket path and restart Metis.")
    : info?.kind === "socket" ? check("portal-socket", true, "The enrollment broker socket exists.")
    : check("portal-socket", false, "The enrollment broker socket is missing or is not a socket.", "Start the enrollment broker service and check that its socket path matches METIS_CLAUDE_CLI_ENROLL_SOCKET."));
}

async function externalChecks(p: ReadinessProbes, out: ReadinessCheck[]) {
  out.push(p.env.METIS_NATIVE_ISOLATION === "1" ? check("isolation", true, "Native isolation is enabled.")
    : check("isolation", false, "METIS_NATIVE_ISOLATION is not set to 1.", "Set METIS_NATIVE_ISOLATION=1 in the Metis service environment and restart Metis."));
  out.push(p.uid === null || p.uid === 0
    ? check("account", false, p.uid === 0 ? "Metis runs as root; Claude CLI enrollment with native isolation needs a non-root service account." : "The account id of the Metis process is unknown.",
      "Run Metis under a dedicated non-root service account (do not combine METIS_NATIVE_ISOLATION with a root install).")
    : check("account", true, `Metis runs as non-root uid ${p.uid}.`));
  out.push(bwrapCheck(p));
  out.push(out[out.length - 1].ok ? await usernsCheck(p, false) : skipped("userns", "bwrap"));
  const cli = checkCliPath(p);
  out.push(cli.check);
  out.push(cli.executable ? await checkCliVersion(p, cli.executable) : skipped("cli-version", "cli-path"));
  out.push(dataDirCheck(p));
  portalChecks(p, out);
}

export async function claudeReadiness(p: ReadinessProbes = defaultProbes()): Promise<ReadinessReport> {
  const checks: ReadinessCheck[] = [platformCheck(p)];
  let mode: ReadinessMode = "unsupported";
  if (p.platform === "linux") {
    const external = ["METIS_CLAUDE_CLI_SIGN_IN_URL", "METIS_CLAUDE_CLI_ENROLL_SOCKET", "METIS_CLAUDE_CODE_CLI"].some((key) => p.env[key]?.trim());
    mode = external ? "external" : "prepared";
    checks.push(archCheck(p), libcCheck(p));
    if (external) await externalChecks(p, checks);
    else await preparedChecks(p, checks);
    const clock = clockCheck(p);
    if (clock) checks.push(clock);
  }
  return { generatedAt: new Date(p.now()).toISOString(), mode, ready: checks.every((item) => item.ok || item.advisory), checks };
}

/** The ids of failed, non-advisory checks, for log lines and error messages that must not repeat details. */
export function failedReadinessChecks(report: ReadinessReport): string[] {
  return report.checks.filter((item) => !item.ok && !item.advisory).map((item) => item.id);
}

function fileKind(stat: Stats): FileInfo["kind"] {
  return stat.isSocket() ? "socket" : stat.isDirectory() ? "dir" : stat.isFile() ? "file" : "other";
}

export function defaultProbes(): ReadinessProbes {
  const runEnv = { PATH: "/usr/sbin:/usr/bin:/sbin:/bin", LC_ALL: "C", HOME: "/nonexistent" } as unknown as NodeJS.ProcessEnv;
  return {
    platform: process.platform,
    arch: process.arch,
    uid: typeof process.geteuid === "function" ? process.geteuid() : null,
    env: process.env,
    now: () => Date.now(),
    appRoot: config.root,
    dataDir: config.dataDir,
    stat(file) {
      try {
        const info = lstatSync(file);
        return { kind: fileKind(info), uid: info.uid, mode: info.mode & 0o7777, mtimeMs: info.mtimeMs };
      } catch { return null; }
    },
    executable(file) {
      try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
    },
    writable(dir) {
      try { accessSync(dir, constants.W_OK | constants.X_OK); return statSync(dir).isDirectory(); } catch { return false; }
    },
    read(file) {
      try { return readFileSync(file, "utf8").slice(0, 4096); } catch { return null; }
    },
    realpath(file) {
      try { return realpathSync(file); } catch { return null; }
    },
    run(file, args, timeoutMs) {
      return new Promise((resolve) => {
        execFile(file, args, { timeout: timeoutMs, maxBuffer: 16 * 1024, encoding: "utf8", env: runEnv, windowsHide: true }, (error, stdout, stderr) => {
          const failure = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
          resolve({
            code: failure ? (typeof failure.code === "number" ? failure.code : null) : 0,
            stdout: String(stdout ?? "").slice(0, 2048),
            stderr: String(stderr ?? "").slice(0, 2048),
            timedOut: Boolean(failure?.killed),
            ...(failure && typeof failure.code === "string" ? { error: failure.code } : {}),
          });
        });
      });
    },
    preparedHealth: preparedClaudeHealth,
    async registry(url, timeoutMs) {
      try {
        const response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
        void response.body?.cancel().catch(() => undefined);
        return { ok: true, detail: `HTTP ${response.status}` };
      } catch (error) {
        const cause = (error as { cause?: { code?: unknown } })?.cause?.code;
        return { ok: false, detail: typeof cause === "string" ? cause : sanitizeDiagnostic(error, 80) };
      }
    },
  };
}
