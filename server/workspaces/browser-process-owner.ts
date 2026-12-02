import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

type Identity = { pid: number; state: string; parent: number; group: number; session: number; started: number };

async function identity(pid: number): Promise<Identity | undefined> {
  const stat = await readFile("/proc/" + pid + "/stat", "utf8").catch(() => "");
  if (!stat) return;
  const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
  return { pid, state: fields[0], parent: +fields[1], group: +fields[2], session: +fields[3], started: +fields[19] };
}

const command = (pid: number) => readFile("/proc/" + pid + "/cmdline", "utf8")
  .then(value => value.split("\0")).catch(() => [] as string[]);

/**
 * A launch token, plus the kernel identity of Playwright's own detached child.
 * Never discover a browser by process name, profile alone, or a stale PID file.
 */
export class BrowserProcessOwner {
  readonly arg = "--metis-browser-launch=" + randomUUID();
  private leader?: Identity;
  private observer?: ReturnType<typeof setInterval>;
  private finding?: Promise<void>;
  constructor(private profile?: string) {}

  observeStartup() {
    if (process.platform !== "linux") return;
    this.observer = setInterval(() => { void this.identify(); }, 40);
    this.observer.unref();
  }

  async finishStartup() {
    if (this.observer) clearInterval(this.observer);
    this.observer = undefined;
    await this.identify();
  }

  private identify(): Promise<void> {
    if (this.leader || process.platform !== "linux") return Promise.resolve();
    return this.finding ??= (async () => {
      // Playwright's in-process launcher spawns a detached process on Linux.
      const children = await readFile("/proc/self/task/" + process.pid + "/children", "utf8").catch(() => "");
      for (const pid of children.trim().split(/\s+/).map(Number).filter(Boolean)) {
        const first = await identity(pid);
        if (!first || first.parent !== process.pid || first.group !== pid || first.session !== pid) continue;
        const args = await command(pid);
        if (!args.includes(this.arg) || (this.profile && !args.includes("--user-data-dir=" + this.profile))) continue;
        const second = await identity(pid);
        if (second?.started === first.started && second.parent === process.pid && second.session === pid) {
          this.leader = first;
          return;
        }
      }
    })().finally(() => { this.finding = undefined; });
  }

  private async liveGroup(): Promise<Identity[]> {
    const leader = this.leader;
    if (!leader) return [];
    const current = await identity(leader.pid);
    // A reallocated leader PID proves the original session no longer exists.
    if (current && current.started !== leader.started) return [];
    if (current && (current.session !== leader.pid || current.group !== leader.pid)) return [];
    const pids = (await readdir("/proc")).filter(name => /^\d+$/.test(name)).map(Number);
    const members: Identity[] = [];
    // Bound the number of open proc files on busy hosts.
    for (let i = 0; i < pids.length; i += 32) {
      for (const entry of await Promise.all(pids.slice(i, i + 32).map(identity))) {
        if (entry && entry.session === leader.pid && entry.group === leader.pid && entry.state !== "Z"
          && entry.started >= leader.started) members.push(entry);
      }
    }
    return members;
  }

  async reap(force: boolean) {
    await this.finishStartup();
    if (process.platform !== "linux") {
      if (force) throw new Error("Browser process closure could not be confirmed on this platform.");
      return;
    }
    // A respectful close flushes the persistent profile. If the driver timed
    // out/disconnected, no other context may reuse this profile until we reap it.
    if (!this.leader) {
      if (force) throw new Error("Browser process ownership could not be confirmed.");
      return;
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      const members = await this.liveGroup();
      if (!members.length) return;
      if (force || attempt >= 2) {
        for (const member of members) {
          const current = await identity(member.pid);
          if (!current || current.started !== member.started || current.session !== member.session || current.group !== member.group) continue;
          try { process.kill(member.pid, "SIGKILL"); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
        }
      }
      await sleep(50);
    }
    throw new Error("Owned browser processes did not exit.");
  }
}
