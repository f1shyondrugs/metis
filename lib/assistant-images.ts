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

/** Collect actual Markdown images without moving them out of the response text. */
export function prepareAssistantMarkdown(content: string) {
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
