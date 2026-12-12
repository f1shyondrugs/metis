// The A/B updater type-checks the credential service in a staging directory that only holds
// services/browser-login/** and a fixed file allowlist. An import leaving that set passes every
// normal gate and only fails on the live host, so this locks the import closure in the repository.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// Mirrors MODULAR_CREDENTIAL_FILES in the A/B updater (metis-ab.py, operator tooling outside this
// repository). Change it only together with the updater; scripts/verify-credential-staging.sh repeats it.
const MODULAR_CREDENTIAL_FILES = [
  "features/settings/sections/named-vault-contract.ts",
  "server/auth/protected-login-contract.ts",
  "server/auth/protected-login-errors.ts",
  "server/auth/url-security.ts",
  "server/devices/native-isolation-policy.ts",
  "server/workspaces/browser-redaction.ts",
  "server/workspaces/browser-screenshot-policy.ts",
  "server/workspaces/browser-secure-input.ts",
  "shared/contracts/credential-vault.ts",
];
const SERVICE_DIR = "services/browser-login";

function serviceSources() {
  return readdirSync(path.join(root, SERVICE_DIR), { recursive: true })
    .map((name) => `${SERVICE_DIR}/${String(name).split(path.sep).join("/")}`)
    .filter((file) => /\.(ts|mts|mjs)$/.test(file));
}

function isStaged(file) {
  return file.startsWith(`${SERVICE_DIR}/`) || MODULAR_CREDENTIAL_FILES.includes(file);
}

function resolveImport(from, specifier) {
  const base = path.posix.join(path.posix.dirname(from), specifier);
  return [base, `${base}.ts`, `${base}.mts`, `${base}/index.ts`]
    .find((candidate) => existsSync(path.join(root, candidate)) && statSync(path.join(root, candidate)).isFile());
}

test("the staged credential sources import nothing outside the staging set", () => {
  const offenders = [];
  for (const file of [...MODULAR_CREDENTIAL_FILES, ...serviceSources()]) {
    const source = readFileSync(path.join(root, file), "utf8");
    for (const { fileName: specifier } of ts.preProcessFile(source, true, true).importedFiles) {
      // The staging directory has no tsconfig, so path aliases never resolve there.
      if (specifier.startsWith("@/")) offenders.push(`${file} -> ${specifier} (path alias)`);
      else if (specifier.startsWith(".")) {
        const target = resolveImport(file, specifier);
        if (!target || !isStaged(target)) offenders.push(`${file} -> ${specifier} (${target ?? "unresolved"})`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("the staging script mirrors the same allowlist", () => {
  const script = readFileSync(path.join(root, "scripts/verify-credential-staging.sh"), "utf8");
  const listed = /^files=\(\n([\s\S]*?)^\)$/m.exec(script)?.[1].split("\n").map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(listed, MODULAR_CREDENTIAL_FILES);
});

test("the local container mirror matches shared/contracts/container-runtime", async (t) => {
  const shared = await import("../shared/contracts/container-runtime.ts");
  const local = await import("../server/auth/protected-login-errors.ts");
  const policy = await import("../server/devices/native-isolation-policy.ts");
  const previous = process.env.METIS_RUNTIME;
  t.after(() => {
    if (previous === undefined) delete process.env.METIS_RUNTIME;
    else process.env.METIS_RUNTIME = previous;
  });

  const message = shared.CONTAINER_FEATURE_UNSUPPORTED.protectedLogin;
  assert.equal(local.CONTAINER_PROTECTED_LOGIN_MESSAGE, message);
  for (const value of [undefined, "", "docker", "Docker", "podman", "1"]) {
    if (value === undefined) delete process.env.METIS_RUNTIME;
    else process.env.METIS_RUNTIME = value;
    assert.equal(local.inContainerRuntime(), shared.isContainerRuntime(), `METIS_RUNTIME=${value}`);
  }

  process.env.METIS_RUNTIME = "docker";
  assert.equal(new local.ProtectedLoginError("isolation_required").message, message);
  assert.equal(policy.protectedLoginMode(), null);
  assert.equal(policy.nativeIsolationEnabled(), false);
  assert.throws(() => policy.requireProtectedLoginIsolation(), { message });
});
