import type { FileEmbedSpec } from "@/shared/attachments/file-types";

/** Coordinates are device-independent pixels relative to the explicit monitor. */
export type OverlayItem = {
  id: string;
  type: "rect" | "ellipse" | "line" | "arrow" | "path" | "highlight" | "text" | "spotlight" | "card";
  group?: string;
  x: number; y: number; width: number; height: number;
  color?: string; fill?: string; opacity?: number; strokeWidth?: number; radius?: number;
  text?: string; fontSize?: number;
  points?: { x: number; y: number }[];
  doubleArrow?: boolean;
  holes?: { x: number; y: number; width: number; height: number; shape: "rect" | "ellipse"; radius?: number }[];
  content?: { kind: "markdown" | "html" | "graph" | "chart" | "file"; source?: string; spec?: unknown; file?: FileEmbedSpec; imageFit?: "contain" | "cover"; imagePosition?: {x:number;y:number} };
  /** Omitted persists; 0..3600000 milliseconds. */
  ttlMs?: number;
};
export type OverlayState = {
  revision: number;
  items: OverlayItem[];
  display: { id: string; width: number; height: number };
  appearance?: unknown;
  interactiveId: string | null;
};
