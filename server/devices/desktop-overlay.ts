import type { FileEmbedSpec } from "@/shared/attachments/file-types";
import type { OverlayItem, OverlayState } from "@/shared/contracts/desktop-overlay";
import type { UploadedFile } from "@/shared/attachments/upload-limits";
import { parseGraphDocument } from "@/shared/visualization/graph-spec";
import { parseChartDocument } from "@/shared/visualization/chart-spec";
import { assertOverlayJson, normalizeDesktopOverlay } from "../../packages/mcp-gateway/src/tools/devices/desktop-overlay.mjs";

export type { OverlayItem, OverlayState };
export type DesktopOverlayOperation = "status" | "add" | "replace" | "update" | "remove" | "clear" | "undo" | "interact";
/** Agent input deliberately differs from hydrated web/native FileEmbedSpec. */
export type OverlayInputItem = Omit<OverlayItem, "content"> & {
  content?: Omit<NonNullable<OverlayItem["content"]>, "file"> & { file?: { id: string } };
};
export type DesktopOverlayCommand = {
  operation: DesktopOverlayOperation;
  display_id?: string;
  items?: OverlayInputItem[];
  ids?: string[];
  group?: string;
  all?: boolean;
  interactive_id?: string | null;
};

/** Resolve only exact owner-upload IDs, never caller URLs, paths, credentials or export tokens.
 * The resolver is the existing getCompletedUpload(ownerId,id) API at the server boundary.
 */
export function hydrateDesktopOverlay(
  input: unknown,
  ownerId: string,
  resolveUpload: (ownerId: string, id: string) => UploadedFile & {overlayUrl?: string},
): Record<string, unknown> {
  if (!ownerId) throw new Error("desktop_overlay requires an authenticated account");
  const command = normalizeDesktopOverlay(input) as DesktopOverlayCommand;
  const items = command.items?.map((item) => {
    const content = item.content;
    if (!content) return item;
    if (content.kind === "file") {
      const id = content.file!.id;
      const upload = resolveUpload(ownerId, id);
      if (upload.id !== id) throw new Error("desktop_overlay: upload metadata ID mismatch");
      const file: FileEmbedSpec = {
        url: upload.overlayUrl || "/api/file-uploads/" + encodeURIComponent(id) + "/file",
        name: upload.name, mimeType: upload.mimeType, size: upload.size,
      };
      if (!/^\/api\/(?:file-uploads\/[a-zA-Z0-9_-]+\/file|uploads\/[a-zA-Z0-9_-]+\/[^/?#]+)$/.test(file.url)) throw new Error("Invalid resolved overlay attachment URL");
      return { ...item, content: { kind: "file", file, ...(content.imageFit ? {imageFit:content.imageFit}:{}), ...(content.imagePosition ? {imagePosition:content.imagePosition}:{}) } };
    }
    if (content.kind === "graph" || content.kind === "chart") {
      const source = content.source ?? JSON.stringify(content.spec);
      const spec = content.kind === "graph" ? parseGraphDocument(source) : parseChartDocument(source);
      return { ...item, content: { kind: content.kind, spec: JSON.parse(JSON.stringify(spec)) } };
    }
    // HTML remains source for the existing opaque/offline HTML renderer. Never execute it here.
    return item;
  });
  const hydrated = { ...command, ...(items ? { items } : {}) };
  assertOverlayJson(hydrated);
  return hydrated;
}
