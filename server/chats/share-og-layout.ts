// The outer wordmark/caption is the existing Metis link preset. The inset is a
// compact product view: Notebooks' tree and article, or SharedChatView's header,
// transcript. Neutral lines represent content, never real messages. Both windows run below the crop.
export type Box = { left: number; top: number; width: number; height: number };
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
export const ink = { bg: "#070707", outer: "#111111", fg: "#fafafa", muted: "#a1a1a1", border: "#232323" } as const;
export type UiLabel = Box & { text: string; size: number; color: string; weight: "Regular" | "Medium"; align?: "end" };
type UiGlyph = Box & { name: "panel-left" | "plus" | "ellipsis"; color: string };
const glyph = (name: UiGlyph["name"], x: number, y: number, side: number, color: string = ink.muted): UiGlyph =>
  ({ ...box(x, y, side, side), name, color });
const label = (text: string, x: number, y: number, w: number, h: number, size: number, color: string = ink.fg, weight: UiLabel["weight"] = "Regular"): UiLabel =>
  ({ ...box(x, y, w, h), text, size, color, weight });

export function shareOgPreset(kind: "chat" | "note", description: string, hasBanner = false) {
  const note = kind === "note";
  // A note cover is edge-to-edge in its pane. The icon and H1 share the
  // article's left inset; neither moves to the centre when a cover is added.
  const banner = note && hasBanner ? box(293, 199, 854, 120) : null;
  const icon = note ? box(342, banner ? 339 : 238, 46, 46) : null;
  const title = note ? box(342, (icon!.top + icon!.height + 17), 745, banner ? 89 : 125) : box(133, 214, 934, 143);
  const rail = note ? { icon: box(85, 268, 18, 18), label: box(114, 257, 150, 40) } : null;
  const labels: UiLabel[] = [{ ...label(description, 450, 41, 698, 66, 30), align: "end" }];
  const icons: UiGlyph[] = [];
  if (note) {
    labels.push(label("Notebooks", 105, 152, 300, 46, 17, ink.fg, "Medium"),
      label("Pages", 76, 214, 175, 29, 15, ink.muted));
    icons.push(glyph("panel-left", 76, 166, 18), glyph("plus", 1060, 166, 18),
      glyph("ellipsis", 1104, 166, 18));
  }
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="${ink.outer}"/>
    <rect x="52.5" y="151.5" width="1095" height="540" rx="13" fill="${ink.bg}" stroke="#363636"/>
    ${note ? `<path d="M53 198.5h1094 M292.5 199v450" fill="none" stroke="${ink.border}"/>
      <rect x="68" y="257" width="208" height="40" rx="6" fill="#191919"/>` :
      `<path d="M133 384.5h934" stroke="${ink.border}"/>
       <rect x="706" y="414" width="360" height="51" rx="12" fill="#171717"/>
       <rect x="727" y="437" width="254" height="5" rx="2.5" fill="#464646"/>
       <path d="M136 505h511m-511 20h382" stroke="#393939" stroke-width="5" stroke-linecap="round"/>
       <rect x="802" y="605" width="264" height="62" rx="12" fill="#171717"/>
       <rect x="824" y="628" width="169" height="5" rx="2.5" fill="#404040"/>`}
  </svg>`);
  return { background, title, icon, rail, banner, labels, icons };
}
