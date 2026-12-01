import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { CHAT_SHARE_DESCRIPTION, publicChatShareTitle } from "@/lib/chat-share-metadata";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const titleWidth = 680;
const titleHeight = 204;
const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <defs>
    <linearGradient id="fade" x2="0" y2="100%"><stop stop-color="#111" stop-opacity="0"/><stop offset="1" stop-color="#111"/></linearGradient>
  </defs>
  <rect width="1200" height="630" fill="#111"/>
  <text x="1148" y="85" fill="#f3f2ef" text-anchor="end" font-family="sans-serif" font-size="32">${CHAT_SHARE_DESCRIPTION}</text>
  <rect x="52.5" y="151.5" width="1095" height="478" rx="14" fill="#0a0a0a" stroke="#363636"/>
  <path d="M53 198.5h1094 M831.5 152v477" stroke="#252525"/>
  <g fill="none" stroke="#aaa" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
    <rect x="73" y="167" width="17" height="14" rx="3"/><path d="M79 167v14"/>
    <path d="M781 176l5-5m-4 0h4v4"/><rect x="777" y="166" width="14" height="15" rx="3"/>
    <rect x="850" y="167" width="15" height="15" rx="3"/><path d="M854 171h7m-7 4h4"/>
    <path d="M1119 171l8 7m0-7-8 7"/>
  </g>
  <g fill="#bcbcbc" font-family="sans-serif" font-size="17">
    <text x="105" y="181">Shared chat</text>
    <text x="877" y="181">Chat preview</text>
  </g>

  <path d="M106 445.5h672" stroke="#272727"/>
  <rect x="487" y="480" width="291" height="45" rx="12" fill="#191919"/>
  <rect x="510" y="500" width="166" height="5" rx="2.5" fill="#373737"/>
  <circle cx="119" cy="556" r="13" fill="#202020"/>
  <path d="M114 554h10m-9 5h8" stroke="#626262" stroke-width="1.6" stroke-linecap="round"/>
  <rect x="148" y="549" width="280" height="6" rx="3" fill="#373737"/>
  <rect x="148" y="569" width="198" height="5" rx="2.5" fill="#282828"/>

  <rect x="855.5" y="227.5" width="267" height="276" rx="12" fill="#101010" stroke="#252525"/>
  <rect x="877" y="250" width="87" height="31" rx="7" fill="#e9e8e5"/>
  <path d="M890 262h11m-11 5h8" stroke="#272727" stroke-width="1.7" stroke-linecap="round"/>
  <rect x="909" y="263" width="40" height="5" rx="2.5" fill="#6c6c6c"/>
  <rect x="974.5" y="250.5" width="73" height="30" rx="7" fill="#191919" stroke="#2f2f2f"/>
  <rect x="988" y="263" width="44" height="5" rx="2.5" fill="#474747"/>
  <path d="M878 304.5h221" stroke="#252525"/>
  <rect x="878" y="329" width="121" height="10" rx="3" fill="#414141"/>
  <rect x="878" y="353" width="190" height="6" rx="3" fill="#2d2d2d"/>
  <rect x="878" y="373" width="154" height="6" rx="3" fill="#282828"/>
  <rect x="878.5" y="412.5" width="15" height="15" rx="3" fill="none" stroke="#555"/>
  <path d="m882 420 3 3 5-6" fill="none" stroke="#777" stroke-width="1.6" stroke-linecap="round"/>
  <rect x="907" y="416" width="147" height="6" rx="3" fill="#353535"/>
  <rect x="878.5" y="443.5" width="15" height="15" rx="3" fill="none" stroke="#434343"/>
  <rect x="907" y="447" width="115" height="6" rx="3" fill="#292929"/>
  <rect x="52" y="492" width="1096" height="138" fill="url(#fade)"/>
</svg>`);
const markupEscape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);

let wordmark: Promise<Buffer> | undefined;
function renderWordmark() {
  return wordmark ??= readFile(path.join(process.cwd(), "public", "metis-wordmark.svg"), "utf8")
    .then(svg => sharp(Buffer.from(svg.replaceAll("currentColor", "#f3f2ef"))).resize({ width: 154 }).png().toBuffer());
}

async function renderTitle(title: string) {
  // Avoid invisible-only titles; keep grapheme joiners in normal text for shaping.
  const text = markupEscape(/[\p{L}\p{N}\p{P}\p{S}]/u.test(title) ? title : "Shared chat");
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

export async function GET(req: Request) {
  const title = publicChatShareTitle(new URL(req.url).searchParams.get("id"));
  if (!title) return new Response(null, { status: 404, headers });
  // Only the already-public title is read. The surrounding UI is an illustration, not a chat capture.
  const [logo, glyphs] = await Promise.all([renderWordmark(), renderTitle(title)]);
  const image = await sharp(background).composite([
    { input: logo, left: 52, top: 43 },
    { input: glyphs.data, left: 105, top: 320 - Math.floor(glyphs.info.height / 2) },
  ]).png().toBuffer();
  return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/png" } });
}
