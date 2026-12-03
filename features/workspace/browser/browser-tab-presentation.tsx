"use client";

import type { BrowserTab } from "@/shared/contracts/chat-client";
import { WebsiteIcon } from "@/shared/references/website-icon";

export function fitBrowserFrame(
  containerWidth: number,
  containerHeight: number,
  viewportWidth: number,
  viewportHeight: number,
) {
  if (containerWidth <= 0 || containerHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(containerWidth / viewportWidth, containerHeight / viewportHeight);
  return {
    width: Math.max(1, Math.floor(viewportWidth * scale)),
    height: Math.max(1, Math.floor(viewportHeight * scale)),
  };
}

export function BrowserTabIcon({ tab }: { tab: BrowserTab }) {
  return <WebsiteIcon src={tab.favicon} />;
}
