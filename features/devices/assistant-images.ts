import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { defaultUrlTransform } from "react-markdown";

export interface AssistantImage { src: string; alt: string }
interface Node {
  type: string;
  url?: string;
  alt?: string;
  identifier?: string;
  children?: Node[];
}
const parser = unified().use(remarkParse).use(remarkGfm);

// A streaming message re-derives every text block on each event; unchanged
// blocks have identical strings, so a bounded cache avoids re-parsing them.
const PREPARED_CACHE_LIMIT = 400;
const preparedCache = new Map<string, { content: string; images: AssistantImage[] }>();

/** Collect actual Markdown images without moving them out of the response text. */
export function prepareAssistantMarkdown(content: string) {
  const cached = preparedCache.get(content);
  if (cached) {
    preparedCache.delete(content);
    preparedCache.set(content, cached);
    return cached;
  }
  const prepared = parseAssistantMarkdown(content);
  preparedCache.set(content, prepared);
  if (preparedCache.size > PREPARED_CACHE_LIMIT) preparedCache.delete(preparedCache.keys().next().value as string);
  return prepared;
}

function parseAssistantMarkdown(content: string) {
  const tree = parser.parse(content) as Node;
  const definitions = new Map<string, string>();
  const walk = (node: Node, visit: (node: Node) => void) => {
    visit(node);
    node.children?.forEach((child) => walk(child, visit));
  };
  walk(tree, (node) => {
    if (node.type === "definition" && node.identifier && node.url) {
      const identifier = node.identifier.toUpperCase();
      if (!definitions.has(identifier)) definitions.set(identifier, node.url);
    }
  });
  const images: AssistantImage[] = [];
  walk(tree, (node) => {
    if (node.type !== "image" && node.type !== "imageReference") return;
    const url = node.url ?? definitions.get(node.identifier?.toUpperCase() ?? "");
    const src = url ? defaultUrlTransform(url) : "";
    if (!src) return;
    images.push({ src, alt: node.alt || "Image" });
  });
  return { content, images };
}

/** Explicit Markdown embeds take precedence over gallery copies of the same source. */
export function assistantGalleryImages(images: AssistantImage[], inline: ReadonlySet<string>) {
  const seen = new Set(inline);
  return images.filter(({ src }) => {
    if (seen.has(src)) return false;
    seen.add(src);
    return true;
  });
}
