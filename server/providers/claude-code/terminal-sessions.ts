import { createHash, randomBytes } from "node:crypto";
import type { ChildProcessWithoutNullStreams } from "node:child_process";

type LoginChild = Pick<ChildProcessWithoutNullStreams, "stdin" | "stdout" | "stderr" | "on" | "kill">;
type Slot = { connection: string; key: string; active: boolean; timer: NodeJS.Timeout; stop?: () => void; input?: (text: string) => boolean };
const secret = () => randomBytes(32).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const validTerminalKey = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

// Short-lived, one-consumer capabilities, bound to the authenticated owner and saved connection.
// Never store a transcript, stdin, raw ticket or CLI credentials.
export class ClaudeTerminalSessions {
  private slots = new Map<string, Slot>();
  constructor(private inviteMs = 45_000, private activeMs = 300_000, private max = 8) {}
  issue(owner: string, connection: string) {
    if (this.slots.has(owner) || this.slots.size >= this.max) return null;
    const token = secret();
    const timer = setTimeout(() => this.release(owner, slot), this.inviteMs);
    const slot: Slot = {connection, key:hash(token), active:false, timer};
    timer.unref();
    this.slots.set(owner, slot);
    return token;
  }
  private release(owner: string, slot: Slot) {
    if (this.slots.get(owner) !== slot) return;
    this.slots.delete(owner);
    clearTimeout(slot.timer);
    slot.stop?.();
  }
  private find(owner: string, connection: string, key: string, active: boolean) {
    const s = this.slots.get(owner);
    return s && s.connection === connection && s.active === active && validTerminalKey(key) && s.key === hash(key) ? s : undefined;
  }
  open(owner: string, connection: string, ticket: string, spawnLogin: () => LoginChild, signal: AbortSignal) {
    const slot = this.find(owner, connection, ticket, false);
    if (!slot || signal.aborted) return null;
    const key = secret();
    slot.active = true; slot.key = hash(key);
    clearTimeout(slot.timer);
    const end = () => this.release(owner, slot);
    slot.timer = setTimeout(end, this.activeMs); slot.timer.unref();
    let child: LoginChild;
    try { child = spawnLogin(); } catch { end(); return null; }
    let bytes = 0, closed = false, finish: (() => void) | undefined;
    slot.stop = () => {
      closed = true; signal.removeEventListener("abort", end);
      child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy(); child.kill();
      finish?.();
    };
    signal.addEventListener("abort", end, {once:true});
    child.on("error", end); child.on("close", end);
    child.stdin.on("error",end); child.stdout.on("error",end); child.stderr.on("error",end).resume();
    let inputBytes = 0;
    slot.input = value => {
      const n = Buffer.byteLength(value); inputBytes += n;
      if (closed || child.stdin.destroyed || n > 8192 || inputBytes > 64*1024 || child.stdin.writableLength > 16*1024) { end(); return false; }
      child.stdin.write(value); return true;
    };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        finish = () => { try { controller.close(); } catch { /* consumer cancelled */ } };
        child.stdout.on("data", (chunk: Buffer) => {
          if (closed) return;
          bytes += chunk.length;
          if (bytes > 1024*1024) { end(); return; }
          try {
            controller.enqueue(new Uint8Array(chunk));
            if ((controller.desiredSize ?? 0) <= 0) child.stdout.pause();
          } catch { end(); }
        });
      },
      pull() { if (!closed) child.stdout.resume(); },
      cancel: end,
    });
    return {key, stream};
  }
  input(owner: string, connection: string, key: string, value: string) {
    return this.find(owner, connection, key, true)?.input?.(value) === true;
  }
  close(owner: string, connection: string, key: string) {
    const slot = this.find(owner, connection, key, true);
    if (!slot) return false;
    this.release(owner, slot); return true;
  }
}
const globalSessions = globalThis as typeof globalThis & { metisPreparedClaudeTerminals?: ClaudeTerminalSessions };
export const claudeTerminals = globalSessions.metisPreparedClaudeTerminals ??= new ClaudeTerminalSessions();
