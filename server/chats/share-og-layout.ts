// Static preset chrome only. Public title and authorized note media are separate layers.
const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });

const glyphs = {
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/>',
  notebook: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 3v18m4-13h4m-4 4h3"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
};
function glyph(name: keyof typeof glyphs, cx: number, cy: number, size = 22) {
  return `<g transform="translate(${cx-size/2} ${cy-size/2}) scale(${size/24})" fill="none" stroke="#cbcbd0" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${glyphs[name]}</g>`;
}

export function shareOgPreset(kind: "chat" | "note", description: string, hasBanner = false) {
  const note = kind === "note";
  const banner = note && hasBanner ? box(308, 212, 824, 104) : null;
  const icon = note ? (banner ? box(688, 328, 64, 64) : box(684, 236, 72, 72)) : null;
  const title = note ? (banner ? box(348, 406, 744, 140) : box(348, 328, 744, 196)) : box(192, 318, 816, 204);
  const caption = description.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="sans-serif">
    <rect width="1200" height="630" fill="#121214"/>
    <text x="1148" y="80" text-anchor="end" fill="#c6c6cb" font-size="26">${caption}</text>
    <rect x="52.5" y="134.5" width="1095" height="443" rx="16" fill="#101012" stroke="#414145"/>
    <path d="M53 194.5h1094" stroke="#313136"/>
    ${glyph(note ? "notebook" : "chat", 89, 165)}
    <text x="113" y="172" font-size="21" fill="#ececef">${note ? "Notebooks" : "Shared chat"}</text>
    ${note ? glyph("plus", 1066, 165) : ""}${glyph("more", 1110, 165)}
    ${note ? `<path d="M292.5 195v382" stroke="#313136"/>
      <text x="77" y="245" font-size="18" fill="#a2a2a9">Pages</text>
      <rect x="68" y="263" width="208" height="44" rx="8" fill="#26262b"/>`
    : `<rect x="564" y="232" width="72" height="72" rx="18" fill="#26262b"/>
       ${glyph("chat", 600, 268, 36)}`}
  </svg>`);
  return { background, title, icon, banner,
    rail: note ? { icon: box(80, 273, 24, 24), label: box(116, 267, 146, 36) } : null,
  };
}
