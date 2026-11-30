type QuoteSpan = { text: string; breakBefore?: boolean };
type TextPosition = { span: number; offset: number };
type QuoteMatch = { start: TextPosition; end: TextPosition };
const highlightName = "metis-chat-quote";

export function findQuoteMatches(spans: readonly QuoteSpan[], quote: string): QuoteMatch[] {
  const needle = quote.replace(/\s+/g, " ").trim();
  if (!needle) return [];
  let text = "";
  const positions: TextPosition[] = [];
  for (const [span, run] of spans.entries()) {
    for (let offset = run.breakBefore ? -1 : 0; offset < run.text.length; offset++) {
      const character = offset < 0 ? " " : run.text[offset];
      const next = /\s/.test(character) ? " " : character;
      if (next === " " && (!text || text.endsWith(" "))) continue;
      text += next;
      positions.push({ span, offset: Math.max(0, offset) });
    }
  }
  const first = text.indexOf(needle);
  if (first < 0) return [];
  const at = (start: number): QuoteMatch => ({
    start: positions[start],
    end: { ...positions[start + needle.length - 1], offset: positions[start + needle.length - 1].offset + 1 },
  });
  const second = text.indexOf(needle, first + 1);
  return second < 0 ? [at(first)] : [at(first), at(second)];
}

export function locateChatQuote(scroller: HTMLElement, quotingMessage: HTMLElement, quote: string): { range: Range; source: HTMLElement } | null {
  if (!scroller.contains(quotingMessage)) return null;
  let found: { range: Range; source: HTMLElement } | null = null;
  for (const source of scroller.querySelectorAll<HTMLElement>("[data-agent-quote-text]")) {
    if (!(source.compareDocumentPosition(quotingMessage) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    const walker = source.ownerDocument.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    const spans: QuoteSpan[] = [];
    const nodes: Text[] = [];
    let block: Element | null = null;
    let next: Node | null;
    while ((next = walker.nextNode())) {
      const node = next as Text;
      if (!node.data || node.parentElement?.closest("button, input, textarea, [aria-hidden='true']")) continue;
      const parent = node.parentElement?.closest("p,pre,li,blockquote,td,h1,h2,h3,h4,h5,h6") ?? source;
      spans.push({ text: node.data, breakBefore: !!block && parent !== block });
      nodes.push(node);
      block = parent;
    }
    const matches = findQuoteMatches(spans, quote);
    if (matches.length > 1 || (found && matches.length > 0)) return null;
    const match = matches[0];
    if (!match) continue;
    const range = source.ownerDocument.createRange();
    range.setStart(nodes[match.start.span], match.start.offset);
    range.setEnd(nodes[match.end.span], match.end.offset);
    found = { range, source };
  }
  return found;
}

export function markChatQuote(scroller: HTMLElement, match: { range: Range; source: HTMLElement }) {
  const { range, source } = match;
  const registry = globalThis.CSS?.highlights;
  let remove: () => void;
  if (registry && typeof globalThis.Highlight === "function") {
    const highlight = new Highlight(range);
    registry.set(highlightName, highlight);
    remove = () => { if (registry.get(highlightName) === highlight) registry.delete(highlightName); };
  } else {
    source.dataset.agentQuoteMarker = "true";
    remove = () => { delete source.dataset.agentQuoteMarker; };
  }
  const bounds = range.getBoundingClientRect();
  const viewport = scroller.getBoundingClientRect();
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  scroller.scrollTo({ top: scroller.scrollTop + bounds.top - viewport.top - Math.max(0, (viewport.height - bounds.height) / 2), behavior });
  const timer = window.setTimeout(remove, 5000);
  return () => { window.clearTimeout(timer); remove(); };
}
