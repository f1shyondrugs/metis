// Canvas preview extraction and hydration from tool payloads.
import { nestedRecord, nonEmptyString, unwrapToolRecord } from "./payload";

export type CanvasPreview = {
  title: string;
  content: string;
  workspaceLink?: string;
};

export function workspaceIdFromLink(link?: string, kind?: "canvas" | "plan"): string | undefined {
  if (!link) return undefined;
  const match = link.trim().match(/^workspace:\/\/(canvas|plan)\/([^/?#]+)/);
  if (!match) return undefined;
  if (kind && match[1] !== kind) return undefined;
  return match[2];
}

export function canvasFromToolPayload(input?: string, result?: string, detail?: string): CanvasPreview | undefined {
  let title = "";
  let content = "";
  let workspaceLink = "";
  let id = "";
  const titles: string[] = [];

  for (const source of [result, input, detail]) {
    if (!source) continue;
    const record = unwrapToolRecord(source);
    if (record) {
      const canvas = nestedRecord(record, "canvas");
      const value = nestedRecord(record, "value");
      content ||= [
        record.canvas,
        record.content,
        canvas.content,
        value.canvas,
        value.content,
      ].map(nonEmptyString).find(Boolean) || "";
      for (const candidate of [
        record.title,
        record.name,
        canvas.title,
        canvas.name,
        value.title,
        value.name,
      ].map(nonEmptyString)) {
        if (candidate) titles.push(candidate);
      }
      workspaceLink ||= [
        record.workspaceLink,
        canvas.workspaceLink,
        value.workspaceLink,
      ].map(nonEmptyString).find(Boolean) || "";
      id ||= [
        record.id,
        canvas.id,
        value.id,
      ].map(nonEmptyString).find(Boolean) || "";
    } else if (!content && source.trim() && !source.trim().startsWith("{")) {
      content = source.trim();
    }
  }

  title = titles.find((candidate) => candidate !== "Canvas") || titles[0] || "";
  if (!content && !workspaceLink && !id) return undefined;
  return {
    title: title || "Canvas",
    content,
    ...(workspaceLink
      ? { workspaceLink }
      : id ? { workspaceLink: `workspace://canvas/${id}` } : {}),
  };
}

export function hydrateCanvasPreview(
  preview: CanvasPreview | undefined,
  workspaces?: Array<{ id: string; type?: string; name?: string; content?: string }>,
): CanvasPreview | undefined {
  if (!preview && !workspaces?.length) return undefined;
  const id = workspaceIdFromLink(preview?.workspaceLink, "canvas");
  const live = id
    ? workspaces?.find((item) => item.id === id && (item.type === "canvas" || !item.type))
    : undefined;
  if (!live) return preview && (preview.content || preview.workspaceLink) ? preview : undefined;
  const liveTitle = typeof live.name === "string" ? live.name.trim() : "";
  const liveContent = typeof live.content === "string" ? live.content : "";
  return {
    title: (liveTitle && liveTitle !== "Canvas" ? liveTitle : preview?.title) || liveTitle || "Canvas",
    content: liveContent.trim() || preview?.content || "",
    workspaceLink: `workspace://canvas/${live.id}`,
  };
}
