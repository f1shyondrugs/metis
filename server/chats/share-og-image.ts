import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import iconImports from "lucide-react/dynamicIconImports.mjs";
import { ink, type Box, type UiLabel, type shareOgPreset } from "./share-og-layout";
import type { getPublicNoteShareAppearance } from "@/server/notebooks/note-sharing";

type Preset = ReturnType<typeof shareOgPreset>;
type Appearance = NonNullable<Awaited<ReturnType<typeof getPublicNoteShareAppearance>>>;
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
const foreground = ink.fg;
const fontfile = path.join(process.cwd(), "public", "share-fonts", "Geist-Variable.ttf");
const cleanText = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();
const draw = (value: string, size: number, weight: string, color: string, width?: number) => sharp({ text: {
  text: `<span foreground="${color}">${escape(value)}</span>`,
  font: `Geist ${weight} ${size}`, fontfile, ...(width ? { width, wrap: "word-char" as const } : {}), align: "left", rgba: true,
} }).png().toBuffer({ resolveWithObject: true });
type TextLayer = Awaited<ReturnType<typeof draw>>;

async function labelLayer(spec: UiLabel) {
  const img = await draw(spec.text, spec.size, spec.weight, spec.color);
  return { input: img.data, left: spec.left + (spec.align === "end" ? spec.width - img.info.width : 0),
    top: spec.top + Math.floor((spec.height - img.info.height) / 2) };
}

async function ellipsize(label: string, fits: (l: TextLayer) => boolean, render: (s: string) => Promise<TextLayer>) {
  const parts = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(label), s => s.segment);
  let lo = 0, hi = parts.length - 1, best = await render("…");
  while (lo <= hi) {
    const n = Math.floor((lo + hi) / 2);
    const candidate = await render(parts.slice(0, n).join("").trimEnd() + "…");
    if (fits(candidate)) { best = candidate; lo = n + 1; } else hi = n - 1;
  }
  return best;
}

let wordmark: Promise<Buffer> | undefined;
function renderWordmark() {
  return wordmark ??= readFile(path.join(process.cwd(), "public", "metis-wordmark.svg"), "utf8")
    .then(svg => sharp(Buffer.from(svg.replaceAll("currentColor", foreground))).resize({ width: 154 }).png().toBuffer());
}

async function renderTitle(title: string, fallback: string, box: Box, note: boolean) {
  const cleaned = cleanText(title);
  const label = /[\p{L}\p{N}\p{P}\p{S}]/u.test(cleaned) ? cleaned : fallback;
  const fits = (layer: TextLayer) => layer.info.height <= box.height && layer.info.width <= box.width;
  const sizes = note ? [48,42,36] : [54,46,38];
  for (const size of sizes) {
    const layer = await draw(label, size, "Semi-Bold", foreground, box.width);
    if (fits(layer)) return layer;
  }
  return ellipsize(label, fits, s => draw(s, sizes[sizes.length-1], "Semi-Bold", foreground, box.width));
}

async function renderRailLabel(title: string, box: Box): Promise<OverlayOptions> {
  const text = cleanText(title) || "Shared notes";
  const render = (s: string) => draw(s, 15, "Regular", foreground);
  let img = await render(text);
  if (img.info.width > box.width) img = await ellipsize(text, l => l.info.width <= box.width, render);
  return { input: img.data, left: box.left, top: box.top + Math.floor((box.height - img.info.height)/2) };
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

async function glyphSvg(name: keyof typeof iconImports, color: string, size: number) {
  const { __iconNode } = await iconImports[name]();
  const paths = __iconNode.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([key]) => key !== "key").map(([key, val]) => `${key}="${escape(String(val))}"`).join(" ")}/>`).join("");
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`);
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
  const side = Math.round(size * .9);
  const input = await glyphSvg(name, color, side);
  return centered(input, side, side, box);
}

async function renderBanner(banner: NonNullable<Appearance["banner"]>, box: Box): Promise<OverlayOptions | null> {
  const { left, top, width, height } = box;
  const data = banner.kind === "image" ? rasterData(banner.src) : null;
  if (banner.kind === "image" && !data) return null;
  const image = banner.kind === "color"
    ? sharp({ create: { width, height, channels: 4, background: banner.color } })
    : sharp(data!).resize(width, height, { fit: banner.fit, background: "#171717" });
  const input = await image.ensureAlpha().composite([{ input: framedMask(width, height, 0, banner.kind === "image" && banner.fade), blend: "dest-in" }]).png().toBuffer();
  return { input, left, top };
}

export function unavailableShareImage() {
  return new Response(null, { status: 404, headers });
}

/** Composite only projected public appearance; no page capture, remote fetch, or note body. */
export async function shareImageResponse(title: string | null, preset: Preset, appearance?: Appearance) {
  if (!title) return unavailableShareImage();
  const box = preset.title;
  const [logo, glyphs, icon, banner, railLabel, railIcon, labels, controls] = await Promise.all([
    renderWordmark(), renderTitle(title, appearance ? "Shared notes" : "Shared chat", box, !!preset.rail),
    preset.icon ? renderIcon(appearance?.icon ?? null, preset.icon) : null,
    preset.banner && appearance?.banner ? renderBanner(appearance.banner, preset.banner) : null,
    preset.rail ? renderRailLabel(title, preset.rail.label) : null,
    preset.rail ? renderIcon(appearance?.icon ?? null, preset.rail.icon) : null,
    Promise.all(preset.labels.map(labelLayer)),
    Promise.all(preset.icons.map(async g => ({input: await glyphSvg(g.name, g.color, g.width), left:g.left, top:g.top}))),
  ]);
  const layers: OverlayOptions[] = [{ input: logo, left: 52, top: 43 }, ...labels, ...controls];
  if (banner) layers.push(banner);
  if (icon) layers.push(icon);
  if (railIcon) layers.push(railIcon);
  if (railLabel) layers.push(railLabel);
  layers.push({input:glyphs.data,left:box.left,top:box.top});
  if (preset.rail) {
    // Abstract document lines only; never render a note body or sibling titles.
    const top = box.top + glyphs.info.height + 29;
    const count = Math.min(3, Math.floor((590 - top) / 20) + 1);
    if (count > 0) {
      const lines = [450, 531, 302].slice(0, count).map((w, i) => `<rect y="${i*20}" width="${w}" height="4" rx="2" fill="#303030"/>`).join("");
      layers.push({input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="532" height="${count*20}">${lines}</svg>`),left:box.left,top});
    }
  }
  const image = await sharp(preset.background).composite(layers).png().toBuffer();
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/png" } });
}
