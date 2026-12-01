"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import { resolveDefaultDisplayMode } from "@/lib/agent/surfaces/native/schema";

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
 * Returns whether the viewport is wide enough (>= 1100px) for the desktop Split-Pane Canvas.
 * Defaults to false during SSR and in test environments without matchMedia.
 */
export function useIsSplitViewport(override?: boolean): boolean {
  const matches = useSyncExternalStore(subscribeSplitViewport, getSplitViewportSnapshot, () => false);
  return typeof override === "boolean" ? override : matches;
}

/**
 * Computes whether a surface should default to opening in the Split Canvas on desktop.
 */
export function defaultDisplayMode(surface: HostSurface): "inline" | "canvas" {
  if (surface.view.kind === "reactive") {
    return resolveDefaultDisplayMode(surface.view.reactive);
  }
  if (surface.view.kind === "sandbox") {
    return surface.view.document.displayMode === "canvas" ? "canvas" : "inline";
  }
  return "inline";
}

/**
 * Docks a mounted sandbox ViewFrame over the CanvasPane's slot via CSS custom properties
 * without re-parenting the iframe in the DOM (preventing reload / self_navigation teardown).
 */
export function useSandboxCanvasDock(
  active: boolean,
  slotRef: RefObject<HTMLElement | null>,
  rootRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!active) {
      root.style.removeProperty("--rf-canvas-left");
      root.style.removeProperty("--rf-canvas-top");
      root.style.removeProperty("--rf-canvas-w");
      root.style.removeProperty("--rf-canvas-h");
      return;
    }

    const sync = () => {
      const slot = slotRef.current;
      if (!slot) return;
      const rect = slot.getBoundingClientRect();
      root.style.setProperty("--rf-canvas-left", `${Math.round(rect.left)}px`);
      root.style.setProperty("--rf-canvas-top", `${Math.round(rect.top)}px`);
      root.style.setProperty("--rf-canvas-w", `${Math.round(rect.width)}px`);
      root.style.setProperty("--rf-canvas-h", `${Math.round(rect.height)}px`);
    };

    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (ro && slotRef.current) ro.observe(slotRef.current);
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync);
      root.style.removeProperty("--rf-canvas-left");
      root.style.removeProperty("--rf-canvas-top");
      root.style.removeProperty("--rf-canvas-w");
      root.style.removeProperty("--rf-canvas-h");
    };
  }, [active, slotRef, rootRef]);
}
