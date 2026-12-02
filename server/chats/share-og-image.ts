import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const titleWidth = 680;
const titleHeight = 204;
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

const markupEscape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);

let wordmark: Promise<Buffer> | undefined;
function renderWordmark() {
  return wordmark ??= readFile(path.join(process.cwd(), "public", "metis-wordmark.svg"), "utf8")
    .then(svg => sharp(Buffer.from(svg.replaceAll("currentColor", "#f3f2ef"))).resize({ width: 154 }).png().toBuffer());
}

async function renderTitle(title: string, fallbackTitle: string) {
  // Avoid invisible-only titles; keep grapheme joiners in normal text for shaping.
  const text = markupEscape(/[\p{L}\p{N}\p{P}\p{S}]/u.test(title) ? title : fallbackTitle);
  const render = (size: number) => sharp({ text: {
    text: `<span foreground="#f3f2ef">${text}</span>`,
    font: `sans bold ${size}`, width: titleWidth, wrap: "word-char", rgba: true,
  } }).png().toBuffer({ resolveWithObject: true });
  const pointSize = Array.from(title).length > 65 ? 48 : 64;
  let layer = await render(pointSize);
  if (layer.info.height > titleHeight) layer = await render(42);
  if (layer.info.height > titleHeight) {
    layer = await sharp(layer.data).resize({ height: titleHeight }).png().toBuffer({ resolveWithObject: true });
  }
  return layer;
}


/** Renders only explicitly public display text, never a capture of shared content. */
export async function shareImageResponse(title: string | null, background: Buffer, layout: {fallbackTitle: string; left: number; centerY: number}) {
  if (!title) return new Response(null, { status: 404, headers });
  const [logo, glyphs] = await Promise.all([renderWordmark(), renderTitle(title, layout.fallbackTitle)]);
  const image = await sharp(background).composite([
    { input: logo, left: 52, top: 43 },
    { input: glyphs.data, left: layout.left, top: layout.centerY - Math.floor(glyphs.info.height / 2) },
  ]).png().toBuffer();
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/png" } });
}
