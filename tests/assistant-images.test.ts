import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assistantGalleryImages, prepareAssistantMarkdown } from "../features/devices/assistant-images";

Object.assign(globalThis, { React });
createRequire(import.meta.url).extensions[".css"] = () => {};

const generated = "/api/file-uploads/11111111-1111-1111-1111-111111111111/file";
const uploaded = "/api/uploads/chat/figure.png";
const external = "https://example.com/a.png";

test("collects inline and reference images without moving them out of the original response", () => {
  const content = 'Before ![One](' + external + ' "Title") after.\n\n![Two][photo]\n\n[photo]: ' + uploaded + '\n[photo]: /ignored.png\n\n[Download](/file.pdf)';
  assert.deepEqual(prepareAssistantMarkdown(content), {
    content,
    images: [{ src: external, alt: "One" }, { src: uploaded, alt: "Two" }],
  });
});

test("code examples, escaped Markdown and unfinished streaming images do not suppress gallery entries", () => {
  const content = [
    "`![Example](/example.png)`",
    "```md\n![Code](/code.png)\n```",
    "\\![Escaped](/escaped.png)",
    "![Pending](https://example.com/",
  ].join("\n\n");
  assert.deepEqual(prepareAssistantMarkdown(content), { content, images: [] });
});

test("only actual inline image sources are excluded from the bare attachment gallery", () => {
  const content = "![Chart](" + generated + ")\n[Download](" + uploaded + ")\n![Unavailable](javascript:alert)";
  const inline = new Set(prepareAssistantMarkdown(content).images.map(image => image.src));
  assert.deepEqual([...inline], [generated]);
  assert.deepEqual(assistantGalleryImages([
    { src: generated, alt: "Chart attachment" },
    { src: uploaded, alt: "First" },
    { src: uploaded, alt: "Duplicate" },
    { src: "/two.png", alt: "Second" },
  ], inline), [{ src: uploaded, alt: "First" }, { src: "/two.png", alt: "Second" }]);
});

test("assistant Markdown keeps images in text order and only unlinked images open the viewer", async () => {
  const { StreamingMarkdown } = await import("../shared/editor/markdown");
  const content = [
    'Before ![Generated chart](' + generated + ' "Chart title") after.',
    '[![Linked upload][asset]](https://example.com/report)',
    '[asset]: ' + uploaded,
    '![](' + external + ')',
    '![Unavailable](javascript:alert)',
  ].join("\n\n");
  const html = renderToStaticMarkup(React.createElement(StreamingMarkdown, { content, streaming: false, inlineAssistantImages: true }));
  assert.match(html, /<p>Before <button[^>]*aria-label="Enlarge Generated chart"[^>]*><img[^>]*src="\/api\/file-uploads\/[^"]+\/file"[^>]*alt="Generated chart"[^>]*title="Chart title"[^>]*><\/button> after\.<\/p>/);
  assert.match(html, /<a[^>]*href="https:\/\/example\.com\/report"[^>]*>[\s\S]*?<img[^>]*src="\/api\/uploads\/chat\/figure\.png"[^>]*alt="Linked upload"[^>]*><\/a>/);
  assert.match(html, /<img[^>]*src="https:\/\/example\.com\/a\.png"[^>]*alt=""[^>]*loading="lazy"[^>]*referrerPolicy="no-referrer"/);
  assert.match(html, /<span>Unavailable<\/span>/);
  assert.match(html, /aria-label="Enlarge Image"/);
  assert.doesNotMatch(html, /src="javascript:|aria-label="Enlarge Linked upload"|data-file-embed=/);
  assert.equal((html.match(/<button\b/g) ?? []).length, 2);
});

test("assistant flag never widens a public Markdown asset projection", async () => {
  const { Markdown } = await import("../shared/editor/markdown");
  const projected = "/api/share/attachment?id=shared&name=figure.png";
  const html = renderToStaticMarkup(React.createElement(Markdown, {
    inlineAssistantImages: true,
    publicShare: { chatShareId: "shared", noteIds: [], assets: { [uploaded]: projected } },
    content: "![Visible](" + uploaded + ")\n\n![Private](" + generated + ")",
  }));
  assert.match(html, /src="\/api\/share\/attachment\?id=shared(?:&amp;|&)name=figure\.png"/);
  assert.doesNotMatch(html, /src="\/api\/(?:file-uploads|uploads)\/|<button\b|data-image-viewer/);
  assert.match(html, /<span>Private<\/span>/);
});
