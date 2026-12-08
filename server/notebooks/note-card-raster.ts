import sharp from "sharp";
import { MAX_INLINE_IMAGE_BYTES } from "@/shared/attachments/upload-limits";
import { parseNoteIcon, type NoteIconValue } from "@/shared/references/note-icon";
import type { ImageFraming } from "@/shared/attachments/image-framing";
import { readSafeFile } from "@/server/workspaces/safe-file-read";

export type CardBanner = { kind: "color"; color: string } |
  { kind: "image"; src: string; fit: "contain" | "cover"; fade: boolean };

function rasterMime(b: Buffer) {
  if (b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return "image/jpeg";
  if (b.toString("ascii",0,4) === "RIFF" && b.toString("ascii",8,12) === "WEBP") return "image/webp";
  if (["GIF87a","GIF89a"].includes(b.toString("ascii",0,6))) return "image/gif";
  return null;
}

async function png(bytes: Buffer, width: number, height: number, framing: ImageFraming | null) {
  const img = sharp(bytes, { limitInputPixels: 16_000_000, pages: 1, failOn: "warning" }).timeout({seconds: 3});
  const meta = await img.metadata();
  if (!meta.width || !meta.height || !["png","jpeg","webp","gif"].includes(meta.format) ||
      meta.width * meta.height > 16_000_000) return null;
  img.autoOrient();
  if (framing?.mode === "crop") {
    const {width:w, height:h} = meta.autoOrient;
    const a = framing.area;
    const left = Math.min(w-1, Math.floor(w*a.x/100)), top = Math.min(h-1, Math.floor(h*a.y/100));
    img.extract({left, top, width: Math.min(w-left,Math.max(1,Math.round(w*a.width/100))),
      height: Math.min(h-top,Math.max(1,Math.round(h*a.height/100)))});
  }
  const output = await img.resize({width,height,fit:"inside",withoutEnlargement:true}).png().toBuffer();
  return "data:image/png;base64," + output.toString("base64");
}

export async function cardIcon(value?: string | null): Promise<NoteIconValue | null> {
  const icon = parseNoteIcon(value);
  if (!icon || (icon.kind === "emoji" && icon.text.length > 64)) return null;
  if (icon.kind !== "image") return icon;
  try {
    // parseNoteIcon accepted only the bounded, self-contained noteimg WebP format.
    const src = await png(Buffer.from(icon.src.split(",")[1], "base64"),64,64,null);
    return src ? {kind:"image",src} : null;
  } catch { return null; }
}

/** Only pass a file resolved against the live public root's attachment namespace. */
export async function cardBanner(file: string, mime: string, framing: ImageFraming | null): Promise<CardBanner | null> {
  if (!["image/png","image/jpeg","image/gif","image/webp"].includes(mime)) return null;
  try {
    const bytes = readSafeFile(file, MAX_INLINE_IMAGE_BYTES);
    if (rasterMime(bytes) !== mime) return null;
    const src = await png(bytes,1200,630,framing);
    return src ? {kind:"image",src,fit:framing?.mode === "fit" ? "contain" : "cover",fade:framing?.bannerStyle === "fade"} : null;
  } catch { return null; }
}
