import assert from "node:assert/strict";
import { test } from "node:test";
import { protectedBootstrapAsset, protectedBootstrapResponseHeaders } from "../services/browser-login/public-bootstrap-assets";

const request = {
  frameUrl: "https://mail.zoho.eu/zm/#mail/folder/inbox",
  url: "https://static.zohocdn.com/zmail/zm/650.0/js/main.js",
  method: "GET",
  resourceType: "script",
  mainFrame: true,
  hasBody: false,
};

test("the Zoho EU mail top frame can load only approved public scripts and CSS", () => {
  for (const [resourceType, url] of [
    ["script", request.url],
    ["stylesheet", "https://static.zohocdn.com/zmail/zm/650.0/css/mail.css"],
  ]) {
    const asset = protectedBootstrapAsset({ ...request, url, resourceType });
    assert.equal(asset?.url.href, url);
    assert.equal(asset?.kind, resourceType);
  }
  for (const overrides of [
    { frameUrl: "https://accounts.zoho.eu/signin" },
    { frameUrl: "https://mail.zoho.eu/elsewhere" },
    { mainFrame: false },
    { method: "POST" },
    { hasBody: true },
    { resourceType: "xhr" },
    { resourceType: "document" },
    { resourceType: "stylesheet" }, // JS masquerading as CSS
    { url: "https://evil.example/zmail/main.js" },
    { url: "https://static.zohocdn.com.evil.example/zmail/main.js" },
    { url: "https://static.zohocdn.com@evil.example/zmail/main.js" },
    { url: "https://static.zohocdn.com:443/zmail/main.js" },
    { url: "http://static.zohocdn.com/zmail/main.js" },
    { url: "https://static.zohocdn.com/another-app/main.js" },
    { url: "https://static.zohocdn.com/zmail/main.js?token=redacted" },
    { url: "https://static.zohocdn.com/zmail/main.js#fragment" },
    { url: "https://static.zohocdn.com/zmail/../zmail/main.js" },
    { url: "https://static.zohocdn.com/zmail/%6dain.js" },
    { url: "https://static.zohocdn.com/zmail/this-is-not-a-script.json" },
  ]) assert.equal(protectedBootstrapAsset({ ...request, ...overrides }), null, JSON.stringify(overrides));
});

test("only the correct MIME and anonymous CORS headers survive, never cookies or redirects", () => {
  assert.deepEqual(protectedBootstrapResponseHeaders("script", {
    "content-type": "application/javascript; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-credentials": "true",
    "set-cookie": ["session=should-not-be-forwarded"],
    location: "https://somewhere.example/",
  }), {
    "content-type": "application/javascript; charset=utf-8",
    "access-control-allow-origin": "*",
    "x-content-type-options": "nosniff",
  });
  assert.equal(protectedBootstrapResponseHeaders("stylesheet", { "content-type": "text/html" }), null);
  assert.equal(protectedBootstrapResponseHeaders("script", { "content-type": "application/json" }), null);
  assert.equal(protectedBootstrapResponseHeaders("script", {
    "content-type": "application/javascript", "content-encoding": "gzip",
  }), null);
  assert.deepEqual(protectedBootstrapResponseHeaders("stylesheet", {
    "content-type": "text/css", "access-control-allow-origin": "https://somewhere.example",
  }), { "content-type": "text/css", "x-content-type-options": "nosniff" });
});
