export type BrainPage = { id: string; projectId: string | null; title: string };
export type BrainBranch = { projectId: string | null; name: string; pages: BrainPage[] };
export type BrainIndex = { branches: BrainBranch[]; edges: Array<{ from: string; to: string; manual?: true }> };
export type BrainDocument = BrainPage & { markdown: string; revision: string };

export const BRAIN_MARKDOWN_MAX = 10_000;
const PAGE_ID = /^[a-z\d][a-z\d_-]{0,127}$/i;
export const isBrainPageId = (id: unknown): id is string => typeof id === "string" && PAGE_ID.test(id);
export const brainPageHref = (id: string) => "/?c=notes#brain-" + encodeURIComponent(id);

export function brainHash(hash: string): string | null | undefined {
  if (hash === "#brain") return null;
  if (!hash.startsWith("#brain-")) return undefined;
  try {
    const id = decodeURIComponent(hash.slice(7));
    return isBrainPageId(id) ? id : undefined;
  } catch { return undefined; }
}

export function brainCodeMask(markdown: string) {
  return markdown.replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1[^\n]*$/gm, "").replace(/(`+)[^\n]*?\1/g, "");
}

export function brainConnections(pages: Array<BrainPage & { markdown: string }>): BrainIndex["edges"] {
  const ids = new Set(pages.map(page => page.id));
  const names = new Map<string, string | null>();
  for (const page of pages) {
    const title = page.title.trim().toLowerCase();
    names.set(title, names.has(title) ? null : page.id);
  }
  const edges: BrainIndex["edges"] = [];
  for (const page of pages) {
    const targets = new Set<string>();
    const text = brainCodeMask(page.markdown);
    for (const match of text.matchAll(/\[\[([^\[\]\n]{1,160})\]\]|\]\(\/\?c=notes#brain-([a-z\d_-]{1,128})\)/gi)) {
      const target = match[2] || names.get(match[1].trim().toLowerCase());
      if (target && target !== page.id && ids.has(target)) targets.add(target);
    }
    for (const to of targets) edges.push({ from: page.id, to });
  }
  return edges;
}
