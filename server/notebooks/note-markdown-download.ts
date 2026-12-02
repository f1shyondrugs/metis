import { noteDisplayTitle } from "@/shared/references/notes-tree";

export function noteMarkdownDownload(note: { title: string; content: string }, extraHeaders?: HeadersInit) {
  const name = noteDisplayTitle(note.title).replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, "_").trim() || "Untitled";
  const filename = Buffer.from(name, "utf8").toString("utf8") + ".md";
  const encoded = encodeURIComponent(filename).replace(/'/g, "%27");
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "text/markdown; charset=utf-8");
  headers.set("Content-Disposition", `attachment; filename="page.md"; filename*=UTF-8''${encoded}`);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", "private, no-store");
  return new Response(note.content, { headers });
}
