import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import iconImports from "lucide-react/dynamicIconImports.mjs";
import type { shareOgPreset } from "./share-og-layout";
import type { getPublicNoteShareAppearance } from "@/server/notebooks/note-sharing";

type Preset = ReturnType<typeof shareOgPreset>;
type Box = { left: number; top: number; width: number; height: number };
type Appearance = NonNullable<Awaited<ReturnType<typeof getPublicNoteShareAppearance>>>;
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
const foreground = "#f3f2ef";

let wordmark: Promise<Buffer> | undefined;
function renderWordmark() {
  return wordmark ??= readFile(path.join(process.cwd(), "public", "metis-wordmark.svg"), "utf8")
    .then(svg => sharp(Buffer.from(svg.replaceAll("currentColor", foreground))).resize({ width: 154 }).png().toBuffer());
}

async function renderTitle(title: string, fallback: string, box: Box) {
  const clean = title.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();
  const label = /[\p{L}\p{N}\p{P}\p{S}]/u.test(clean) ? clean : fallback;
  const draw = (value: string, size: number) => sharp({ text: {
    text: `<span foreground="${foreground}">${escape(value)}</span>`,
    font: `sans bold ${size}`, width: box.width, align: "centre", wrap: "word-char", rgba: true,
  } }).png().toBuffer({ resolveWithObject: true });
  for (const size of [62, 52, 42]) {
    const layer = await draw(label, size);
    if (layer.info.height <= box.height && layer.info.width <= box.width) return layer;
  }
  // Prefer a readable, grapheme-safe ellipsis over squashing a long title.
  const parts = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(label), s => s.segment);
  let low = 0, high = parts.length - 1, best = await draw("…", 42);
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const layer = await draw(parts.slice(0, mid).join("").trimEnd() + "…", 42);
    if (layer.info.height <= box.height && layer.info.width <= box.width) { best = layer; low = mid + 1; }
    else high = mid - 1;
  }
  return best;
}

async function renderRailLabel(title: string, box: Box): Promise<OverlayOptions> {
  const clean = /[\p{L}\p{N}\p{P}\p{S}]/u.test(title) ? title : "Shared notes";
  const draw = (label: string) => sharp({ text: { text: `<span foreground="#ebebef">${escape(label)}</span>`,
    font: "sans 17", rgba: true } }).png().toBuffer({ resolveWithObject: true });
  let layer = await draw(clean);
  if (layer.info.width > box.width) {
    const parts = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(clean), s => s.segment);
    let lo = 0, hi = parts.length - 1;
    layer = await draw("…");
    while (lo <= hi) {
      const n = Math.floor((lo + hi) / 2);
      const candidate = await draw(parts.slice(0, n).join("").trimEnd() + "…");
      if (candidate.info.width <= box.width) { layer = candidate; lo = n + 1; }
      else hi = n - 1;
    }
  }
  return { input: layer.data, left: box.left, top: box.top + Math.floor((box.height - layer.info.height) / 2) };
}

function centered(input: Buffer, width: number, height: number, box: Box): OverlayOptions {
  return { input, left: box.left + Math.floor((box.width - width) / 2), top: box.top + Math.floor((box.height - height) / 2) };
}

function framedMask(width: number, height: number, radius: number, fade = false) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${fade ? '<defs><linearGradient id="a" x2="0" y2="100%"><stop stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient></defs>' : ''}<rect width="100%" height="100%" rx="${radius}" fill="${fade ? "url(#a)" : "white"}"/></svg>`);
}

// The data layer returns only freshly encoded, size-bounded local rasters;
// a source is never used as a URL, filename, or raw SVG by the compositor.
function rasterData(src: string) {
  const prefix = "data:image/png;base64,";
  return src.startsWith(prefix) ? Buffer.from(src.slice(prefix.length), "base64") : null;
}

async function renderIcon(icon: Appearance["icon"], box: Box): Promise<OverlayOptions> {
  const size = Math.min(box.width, box.height);
  if (icon?.kind === "image") {
    const data = rasterData(icon.src);
    if (data) {
      const input = await sharp(data).resize(size, size, { fit: "contain", background: "#00000000" })
        .composite([{ input: framedMask(size, size, Math.round(size * .20)), blend: "dest-in" }]).png().toBuffer();
      return centered(input, size, size, box);
    }
  }
  if (icon?.kind === "emoji" && /[\p{L}\p{N}\p{P}\p{S}]/u.test(icon.text)) {
    const text = sharp({ text: { text: escape(icon.text), font: "sans 64", rgba: true } });
    const input = await text.png().toBuffer();
    const glyph = await sharp(input).resize(size - 8, size - 8, { fit: "inside" }).png().toBuffer({ resolveWithObject: true });
    return centered(glyph.data, glyph.info.width, glyph.info.height, box);
  }
  // Use the very same Lucide registry as the picker, including aliases. Only
  // library-owned geometry enters this SVG; the only appearance input is hex.
  const name = icon?.kind === "lucide" && Object.hasOwn(iconImports, icon.name)
    ? icon.name as keyof typeof iconImports : "file-text";
  const color = icon?.kind === "lucide" && /^#[\da-f]{6}$/i.test(icon.color ?? "") ? icon.color! : foreground;
  const { __iconNode } = await iconImports[name]();
  const paths = __iconNode.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([key]) => key !== "key").map(([key, val]) => `${key}="${escape(String(val))}"`).join(" ")}/>`).join("");
  const side = Math.round(size * .67);
  const input = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`);
  return centered(input, side, side, box);
}

async function renderBanner(banner: NonNullable<Appearance["banner"]>, box: Box): Promise<OverlayOptions | null> {
  const { left, top, width, height } = box;
  const data = banner.kind === "image" ? rasterData(banner.src) : null;
  if (banner.kind === "image" && !data) return null;
  const image = banner.kind === "color"
    ? sharp({ create: { width, height, channels: 4, background: banner.color } })
    : sharp(data!).resize(width, height, { fit: banner.fit, background: "#171717" });
  const input = await image.ensureAlpha().composite([{ input: framedMask(width, height, 8, banner.kind === "image" && banner.fade), blend: "dest-in" }]).png().toBuffer();
  return { input, left, top };
}

export function unavailableShareImage() {
  return new Response(null, { status: 404, headers });
}

/** Composite only projected public appearance; no page capture, remote fetch, or note body. */
export async function shareImageResponse(title: string | null, preset: Preset, appearance?: Appearance) {
  if (!title) return unavailableShareImage();
  const box = preset.title;
  const [logo, glyphs, icon, banner, railLabel, railIcon] = await Promise.all([
    renderWordmark(), renderTitle(title, appearance ? "Shared notes" : "Shared chat", box),
    preset.icon ? renderIcon(appearance?.icon ?? null, preset.icon) : null,
    preset.banner && appearance?.banner ? renderBanner(appearance.banner, preset.banner) : null,
    preset.rail ? renderRailLabel(title, preset.rail.label) : null,
    preset.rail ? renderIcon(appearance?.icon ?? null, preset.rail.icon) : null,
  ]);
  const layers: OverlayOptions[] = [{ input: logo, left: 52, top: 43 }];
  if (banner) layers.push(banner);
  if (icon) layers.push(icon);
  if (railIcon) layers.push(railIcon);
  if (railLabel) layers.push(railLabel);
  layers.push(centered(glyphs.data, glyphs.info.width, glyphs.info.height, box));
  const image = await sharp(preset.background).composite(layers).png().toBuffer();
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/png" } });
}
