import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildProviderSetupPayload,
  providerAcceptsCustomBaseUrl,
  providerSetupKeyIsOptional,
  validateProviderBaseUrlInput,
} from "../features/settings/providers/provider-base-url";

const compatible = { providerKey: "compat-x", name: "Compat X", kind: "compatible", authTypes: ["api_key", "local"] };

test("only compatible-kind providers get a base URL field", () => {
  assert.equal(providerAcceptsCustomBaseUrl({ kind: "compatible" }), true);
  assert.equal(providerAcceptsCustomBaseUrl({ kind: "api" }), false);
  assert.equal(providerAcceptsCustomBaseUrl(undefined), false);
  assert.equal(providerSetupKeyIsOptional({ kind: "compatible", authTypes: ["api_key", "local"] }), true);
  assert.equal(providerSetupKeyIsOptional({ kind: "compatible", authTypes: ["api_key"] }), false);
  assert.equal(providerSetupKeyIsOptional({ kind: "api", authTypes: ["api_key", "local"] }), false);
});

test("base URL validation mirrors the server rules", () => {
  assert.deepEqual(validateProviderBaseUrlInput(" https://llm.example.test/v1/ "), { ok: true, value: "https://llm.example.test/v1" });
  assert.deepEqual(validateProviderBaseUrlInput("http://127.0.0.1:11434/v1"), { ok: true, value: "http://127.0.0.1:11434/v1" });
  assert.deepEqual(validateProviderBaseUrlInput(""), { ok: true, value: undefined });
  for (const bad of ["ftp://llm.example.test", "javascript:alert(1)", "not a url", "llm.example.test/v1"]) {
    const result = validateProviderBaseUrlInput(bad);
    assert.equal(result.ok, false, bad);
  }
  const creds = validateProviderBaseUrlInput("https://user:pw@llm.example.test/v1");
  assert.equal(creds.ok, false);
  if (!creds.ok) assert.match(creds.error, /embedded credentials/);
  for (const host of ["http://169.254.169.254/latest", "http://metadata.google.internal/x"]) {
    const result = validateProviderBaseUrlInput(host);
    assert.equal(result.ok, false, host);
    if (!result.ok) assert.match(result.error, /metadata/i);
  }
  const required = validateProviderBaseUrlInput("  ", { required: true });
  assert.equal(required.ok, false);
});

test("compatible providers without a default URL require one and may omit the key", () => {
  const missing = buildProviderSetupPayload({ ...compatible, baseUrlInput: "", secret: "" });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.field, "baseUrl");

  const keyless = buildProviderSetupPayload({ ...compatible, baseUrlInput: "https://llm.example.test/v1/", secret: "  " });
  assert.equal(keyless.ok, true);
  if (keyless.ok) {
    assert.equal(keyless.body.authType, "local");
    assert.equal(keyless.body.baseUrl, "https://llm.example.test/v1");
    assert.equal("secret" in keyless.body, false);
  }

  const keyed = buildProviderSetupPayload({ ...compatible, baseUrlInput: "https://llm.example.test/v1", secret: " k-1 " });
  assert.equal(keyed.ok, true);
  if (keyed.ok) {
    assert.equal(keyed.body.authType, "api_key");
    assert.equal(keyed.body.secret, "k-1");
    assert.equal(keyed.body.slug, "compat-x-main");
  }
});

test("a local default URL is pre-filled and can be overridden", () => {
  const local = { ...compatible, providerKey: "local-x", defaultBaseUrl: "http://127.0.0.1:11434/v1" };
  const fallback = buildProviderSetupPayload({ ...local, baseUrlInput: "", secret: "" });
  assert.equal(fallback.ok, true);
  if (fallback.ok) assert.equal(fallback.body.baseUrl, "http://127.0.0.1:11434/v1");
  const custom = buildProviderSetupPayload({ ...local, baseUrlInput: "http://gpu-box.example.test:11434/v1", secret: "" });
  assert.equal(custom.ok, true);
  if (custom.ok) assert.equal(custom.body.baseUrl, "http://gpu-box.example.test:11434/v1");
  const bad = buildProviderSetupPayload({ ...local, baseUrlInput: "ftp://x.example.test", secret: "" });
  assert.equal(bad.ok, false);
});

test("hosted providers keep the fixed default URL and still require a key", () => {
  const hosted = { providerKey: "hosted-x", name: "Hosted X", kind: "api", authTypes: ["api_key"], defaultBaseUrl: "https://api.example.test/v1" };
  const noKey = buildProviderSetupPayload({ ...hosted, baseUrlInput: "https://other.example.test", secret: "" });
  assert.equal(noKey.ok, false);
  if (!noKey.ok) assert.equal(noKey.field, "secret");
  const ok = buildProviderSetupPayload({ ...hosted, baseUrlInput: "https://other.example.test", secret: "k" });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.body.baseUrl, "https://api.example.test/v1");
    assert.equal(ok.body.authType, "api_key");
  }
});

test("the setup dialog (also used by onboarding) renders a labelled base URL field", () => {
  const source = readFileSync(new URL("../features/settings/providers/provider-setup-dialog.tsx", import.meta.url), "utf8");
  assert.match(source, /buildProviderSetupPayload/);
  assert.match(source, /htmlFor="provider-setup-base-url"/);
  assert.match(source, /id="provider-setup-base-url"/);
  assert.match(source, /aria-invalid=/);
  assert.match(source, /role="alert"/);
  assert.ok(
    source.indexOf('id="provider-setup-base-url"') < source.indexOf('id="provider-setup-api-key"'),
    "base URL precedes the API key in focus order",
  );
  assert.doesNotMatch(source, /\.\.\.\(selected\.defaultBaseUrl \? \{ baseUrl: selected\.defaultBaseUrl \} : \{\}\)/);
});
