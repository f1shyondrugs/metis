import type { Metadata } from "next";

export type SharePreview = { title?: string; description?: string; imageUrl?: string };

export const SHARE_PREVIEW_LIMITS = { title: 100, description: 240, imageUrl: 2_048 } as const;

function publicImageUrl(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\<>"'\u0000-\u001f\u007f]/u.test(value)) return undefined;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, "").toLowerCase();
    // A metadata image is only a URL, never fetched or proxied by Metis.
    // Even an explicitly configured preview must not send crawlers to local host names or IPs.
    if (url.protocol !== "https:" || url.username || url.password || url.hash || !host.includes(".") ||
        /^\d+(?:\.\d+){3}$/.test(host) || /\.(?:localhost|local|lan|internal|home|onion|arpa)$/.test(host)) return undefined;
    return url.href.length <= SHARE_PREVIEW_LIMITS.imageUrl ? url.href : undefined;
  } catch { return undefined; }
}

/** Reject malformed fields as one patch rather than silently publishing a partial preview. */
export function parseSharePreview(value: unknown): SharePreview | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const patch = value as Record<string, unknown>;
  const preview: SharePreview = {};
  for (const key of Object.keys(patch)) {
    if (!Object.hasOwn(SHARE_PREVIEW_LIMITS, key)) return null;
    const field = key as keyof SharePreview;
    const raw = patch[field];
    if (typeof raw !== "string" || raw.length > SHARE_PREVIEW_LIMITS[field] || /[\u0000-\u001f\u007f]/.test(raw)) return null;
    const text = raw.trim();
    if (!text) continue;
    if (field === "imageUrl") {
      const url = publicImageUrl(text);
      if (!url) return null;
      preview.imageUrl = url;
    } else {
      preview[field] = text;
    }
  }
  return preview;
}

export function socialShareMetadata(defaultTitle: string, preview?: SharePreview): Metadata {
  const base: Metadata = { title: defaultTitle, robots: { index: false, follow: false, noarchive: true }, referrer: "no-referrer" };
  if (!preview || !Object.keys(preview).length) return base;
  const title = preview.title ?? defaultTitle;
  const { description, imageUrl } = preview;
  return {
    ...base, title, ...(description ? { description } : {}),
    openGraph: { type: "website", title, ...(description ? { description } : {}), ...(imageUrl ? { images: [{ url: imageUrl, alt: title }] } : {}) },
    twitter: { card: imageUrl ? "summary_large_image" : "summary", title,
      ...(description ? { description } : {}), ...(imageUrl ? { images: [imageUrl] } : {}) },
  };
}
