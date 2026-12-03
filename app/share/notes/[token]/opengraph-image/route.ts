import { NOTE_SHARE_DESCRIPTION } from "@/server/notebooks/note-share-metadata";
import { getPublicNoteShareCard } from "@/server/notebooks/note-sharing";
import { shareImageResponse } from "@/server/chats/share-og-image";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A notebook, not a screenshot: the illustration intentionally contains no note data.
const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <rect width="1200" height="630" fill="#111"/>
  <text x="1148" y="85" fill="#f3f2ef" text-anchor="end" font-family="sans-serif" font-size="32">${NOTE_SHARE_DESCRIPTION}</text>
  <rect x="52.5" y="151.5" width="1095" height="478" rx="14" fill="#0b0b0b" stroke="#363636"/>
  <path d="M53 198.5h1094 M292 198.5v430" fill="none" stroke="#292929"/>
  <g fill="#bcbcbc" font-family="sans-serif" font-size="17">
    <text x="106" y="181">Notebooks</text>
    <text x="79" y="235">Pages</text>
  </g>
  <g fill="none" stroke="#a9a9a9" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <rect x="73" y="166" width="17" height="16" rx="3"/><path d="M79 166v16m5-12h3m-3 4h3"/>
    <path d="m1082 167h10m-5-5v10"/><circle cx="1124" cy="174" r="1"/><circle cx="1130" cy="174" r="1"/><circle cx="1136" cy="174" r="1"/>
  </g>
  <rect x="72" y="259" width="200" height="34" rx="6" fill="#292929"/>
  <g fill="#777">
    <rect x="111" y="274" width="95" height="4" rx="2"/>
    <rect x="124" y="325" width="75" height="4" rx="2"/>
    <rect x="124" y="366" width="107" height="4" rx="2"/>
    <rect x="111" y="408" width="84" height="4" rx="2"/>
  </g>
  <g fill="none" stroke="#969696" stroke-width="1.6" stroke-linejoin="round">
    <path d="m88 271 4 5 4-5m13 49h7v12h-7zm0 41h7v12h-7z"/>
    <rect x="87" y="401" width="11" height="13" rx="2"/>
  </g>
  <rect x="351" y="240" width="53" height="53" rx="10" fill="#222"/>
  <g fill="none" stroke="#e0e0df" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path d="M371 253h9l5 5v21h-14zm9 0v6h5m-10 8h6m-6 5h6"/>
  </g>
  <path d="M351 489h686" stroke="#303030"/>
  <g fill="#373737">
    <rect x="352" y="516" width="400" height="6" rx="3"/>
    <rect x="352" y="544" width="321" height="6" rx="3"/>
    <rect x="352" y="572" width="253" height="6" rx="3"/>
  </g>
</svg>`);

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return shareImageResponse(getPublicNoteShareCard(token)?.title ?? null, background, {
    fallbackTitle: "Shared notes", left: 350, centerY: 387,
  });
}
