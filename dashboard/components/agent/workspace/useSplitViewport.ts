"use client";

import { useSyncExternalStore } from "react";

// Whether the viewport is wide enough for the conversation and the workspace side by side (spec
// 10 S10.1). Moved here from useCanvasLayout.ts with the canvas it served.

export const SPLIT_CANVAS_MEDIA = "(min-width: 1100px)";

function subscribeSplitViewport(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(SPLIT_CANVAS_MEDIA);
  if (typeof mq.addEventListener !== "function") return () => {};
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function getSplitViewportSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(SPLIT_CANVAS_MEDIA).matches;
}

/**
 * Returns whether the viewport is 1100px or wider. False during SSR and in test environments
 * without matchMedia; `override` (a fixture seam) wins when given.
 */
export function useIsSplitViewport(override?: boolean): boolean {
  const matches = useSyncExternalStore(subscribeSplitViewport, getSplitViewportSnapshot, () => false);
  return typeof override === "boolean" ? override : matches;
}
