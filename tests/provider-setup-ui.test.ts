import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { providerSetupState } from "../features/settings/providers/provider-setup-state";
import { OAuthFlowPanel, oauthFlowIsActive } from "../features/settings/providers/oauth-flow-panel";
import { ProviderSetupPrompt } from "../features/settings/providers/provider-setup-prompt";

const keyless = { enabled: true, hasSecret: false };

test("a Claude CLI connection counts as connected only after a successful check", () => {
  assert.equal(providerSetupState(null), "none");
  assert.equal(providerSetupState({ providers: [] }), "none");
  // Added, but the sign-in was never verified: the account has a connection that only needs finishing.
  assert.equal(providerSetupState({ providers: [keyless] }), "pending");
  // Verified once and healthy: it is a usable provider even though no secret is stored.
  assert.equal(providerSetupState({ providers: [{ ...keyless, lastCheckedAt: "2026-12-13T21:00:00.000Z" }] }), "ready");
  // The last check failed (expired login): back to pending instead of pretending it works.
  assert.equal(providerSetupState({ providers: [{ ...keyless, lastCheckedAt: "2026-12-13T21:00:00.000Z", lastError: "signed out" }] }), "pending");
});

test("keyed providers and the Cursor SDK keep working as before", () => {
  assert.equal(providerSetupState({ providers: [{ enabled: true, hasSecret: true }] }), "ready");
  assert.equal(providerSetupState({ providers: [{ enabled: true, hasSecret: true, lastError: "rate limited" }] }), "ready");
  assert.equal(providerSetupState({ providers: [{ enabled: false, hasSecret: true }] }), "none");
  assert.equal(providerSetupState({ providers: [{ enabled: false, hasSecret: false }] }), "none");
  assert.equal(providerSetupState({ cursorSdkConfigured: true, providers: [] }), "ready");
  // One usable provider is enough, even next to an unverified CLI connection.
  assert.equal(providerSetupState({ providers: [keyless, { enabled: true, hasSecret: true }] }), "ready");
});

const noop = () => undefined;
const render = (flow: Parameters<typeof OAuthFlowPanel>[0]["flow"], providerKey = "claude-code", code = "") =>
  renderToStaticMarkup(createElement(OAuthFlowPanel, { flow, providerKey, code, onCodeChange: noop, onSubmit: noop, onCancel: noop }));

test("the Claude sign-in offers the paste field, the steps and a cancel button while it waits", () => {
  const html = render({ id: "f", status: "awaiting_auth", authUrl: "https://login.example/authorize?x=1" });
  assert.match(html, /aria-label="Sign-in address or code"/);
  assert.match(html, /Open sign-in page/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /full address/);
  assert.match(html, /localhost refused to connect/);
  assert.match(html, /5 minutes/);
  assert.match(html, /Cancel sign-in/);
  assert.equal(oauthFlowIsActive({ status: "awaiting_auth" }), true);
  // The submit button stays disabled until something was pasted.
  assert.match(html, /<button[^>]*disabled=""[^>]*>[^<]*(<[^>]*>)*\s*Submit/);
  assert.doesNotMatch(render({ id: "f", status: "awaiting_code", manualInputRequired: true }, "claude-code", "http://localhost/callback?code=1"), /<button[^>]*disabled=""[^>]*>\s*Submit/);
});

test("device-code sign-ins show the code instead of a paste field", () => {
  const html = render({ id: "f", status: "awaiting_auth", authUrl: "https://login.example/device", userCode: "ABCD-EFGH", instructions: "Enter the code." }, "codex");
  assert.match(html, /ABCD-EFGH/);
  assert.match(html, /Enter the code\./);
  assert.doesNotMatch(html, /aria-label="Sign-in address or code"/);
  assert.doesNotMatch(html, /localhost refused/);
});

test("a finished sign-in hides the controls and an error stays readable", () => {
  for (const status of ["cancelled", "completed"]) {
    const html = render({ id: "f", status, authUrl: "https://login.example/x", manualInputRequired: true });
    assert.equal(oauthFlowIsActive({ status }), false);
    assert.doesNotMatch(html, /aria-label="Sign-in address or code"|Cancel sign-in|Open sign-in page/);
  }
  const failed = render({ id: "f", status: "error", error: "The sign-in was not finished within 5 minutes." });
  assert.match(failed, /role="alert"[^>]*>The sign-in was not finished within 5 minutes\./);
  assert.doesNotMatch(failed, /Cancel sign-in/);
});

test("the prompt tells a user with an unverified connection to finish it instead of adding another", () => {
  const first = renderToStaticMarkup(createElement(ProviderSetupPrompt, { onClick: noop }));
  assert.match(first, /First add your provider/);
  const pending = renderToStaticMarkup(createElement(ProviderSetupPrompt, { onClick: noop, pending: true }));
  assert.match(pending, /Finish connecting your provider/);
  assert.match(pending, /Check sign-in/);
  assert.doesNotMatch(pending, /First add your provider/);
});
