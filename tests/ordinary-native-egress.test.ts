import { test } from "node:test";
import assert from "node:assert/strict";
import type { BrowserContext } from "playwright";
import { confirmOrdinarySandbox, ordinaryNativeEnabled, resolveOrdinaryEgress } from "../server/workspaces/ordinary-native-launch";

test("egress uses the selected IPv4, rejects mixed/private and host destinations", async () => {
  const resolve = (ips:string[], authority="example.test:443") => resolveOrdinaryEgress(authority,
    async host => { assert.equal(host,"example.test"); return ips.map(address => ({address,family:4})); }, () => ["8.8.8.8"]);
  assert.equal(await resolve(["1.1.1.1"]), "1.1.1.1");
  for (const address of ["127.0.0.1","169.254.169.254","10.0.0.1","100.64.1.1","8.8.8.8","::1"])
    await assert.rejects(resolve(["1.1.1.1",address]), /Denied/);
  await assert.rejects(resolve([]), /Denied/);
  for (const value of ["example.test:80","example.test:443/foo","user@example.test:443","[::1]:443"])
    await assert.rejects(resolve(["1.1.1.1"],value), /authority/);
});

test("admission requires both affirmative status rows from the internal Chromium page", async () => {
  const probe = (rows:string[]) => confirmOrdinarySandbox({newPage: async () => ({
    goto: async (target:string) => assert.equal(target,"chrome://sandbox"),
    locator: () => ({allTextContents:async () => rows}), close: async () => {}
  })} as unknown as BrowserContext);
  await probe(["Namespace Sandbox Yes", "Seccomp-BPF sandbox Yes"]);
  await probe(["Layer 1 Sandbox Namespace","PID namespaces Yes","Seccomp-BPF sandbox Yes"]);
  await assert.rejects(probe(["Layer 1 Sandbox None","PID namespaces Yes","Seccomp-BPF sandbox Yes"]));
  await assert.rejects(probe(["Namespace Sandbox Yes","Seccomp-BPF sandbox No"]));
  await assert.rejects(probe(["SUID sandbox Yes","Seccomp-BPF sandbox Yes"]));
  await assert.rejects(probe([]));
});

test("operator must explicitly select private mode; typos never downgrade", () => {
  const original = process.env.METIS_ORDINARY_BROWSER_MODE;
  try {
    delete process.env.METIS_ORDINARY_BROWSER_MODE; assert.equal(ordinaryNativeEnabled(),false);
    process.env.METIS_ORDINARY_BROWSER_MODE="native-private"; assert.equal(ordinaryNativeEnabled(),true);
    process.env.METIS_ORDINARY_BROWSER_MODE="native"; assert.throws(ordinaryNativeEnabled);
  } finally { if (original === undefined) delete process.env.METIS_ORDINARY_BROWSER_MODE; else process.env.METIS_ORDINARY_BROWSER_MODE=original; }
});
