"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { Button } from "@/components/ui/Button";
import { DEGRADED_CAPTION, showsDegradedCaption, SurfaceHost } from "./SurfaceHost";
import { ViewHostContext, type ViewHost } from "./ViewHostContext";

// The view frame (spec 08 S5, updated in Spec 09): the one wrapper every chain renders in,
// inline at the present / present_visual part that made it. It owns the title, the Expand/Close
// (or Canvas) toggle, the host-rendered action bar, and for a sandbox view the region its
// ask chip portals into (ViewHostContext). Keyed by chain id so updates keep this <section>
// and swap only the SurfaceHost inside it.

export const EXPAND_TEXT = "Expand";
export const CLOSE_TEXT = "Close";
export const CLOSE_LABEL = "Close expanded view";
/** How long a closing view keeps its fixed layout: the 120ms fade out and a little slack. */
export const CLOSE_FADE_MS = 150;

type Fade = "open" | "close" | null;

/**
 * Focuses a control in this page, also when focus is inside a view's sandbox iframe (an
 * Escape pressed in the frame). Chromium and WebKit move focus out of the frame on
 * element.focus() alone; Firefox keeps the frame's browsing context focused, so the page's
 * activeElement stays the iframe. Blurring the iframe gives focus back to this document,
 * and focusing the window makes it the focused browsing context, before the control takes
 * focus. With focus already in the page (Close, Escape on the page) this is a plain focus.
 */
export function focusInPage(el: HTMLElement): void {
  const active = document.activeElement;
  if (active instanceof HTMLIFrameElement) {
    active.blur();
    window.focus();
  }
  el.focus({ preventScroll: true });
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The heading of a view: its payload's title when it has one, else "View". */
export function viewTitle(surface: HostSurface): string {
  const title =
    surface.view.kind === "reactive"
      ? surface.view.reactive.title
      : surface.view.kind === "tree"
        ? surface.view.tree.title
        : surface.view.kind === "sandbox"
          ? surface.view.document.title
          : surface.payload.title;
  return typeof title === "string" && title.trim() !== "" ? title : "View";
}

export interface ViewFrameProps {
  chain: HostChain;
  onIntent: (surfaceId: string, intent: ActionIntent, source: "host" | "frame") => void;
  onPrepSettled: (surfaceId: string, jobId: string) => void;
  onFallback?: (surfaceId: string) => void;
  onSteer?: (prompt: string) => void;
  /** Optional controlled state for Reactive Native surfaces (shared with Split Canvas). */
  reactiveState?: ReactiveSurfaceState;
  onReactiveStateChange?: (next: ReactiveSurfaceState) => void;
  /** This frame is the expanded one (spec 08 S6). */
  expanded: boolean;
  /** Desktop split-pane canvas dock mode (Spec 09 S6): keeps the iframe mounted without reparenting. */
  canvasDocked?: boolean;
  onExpand: () => void;
  onCollapse: () => void;
  /**
   * Escape from inside the view (the sandbox frame's in-frame Escape). The page passes its
   * gated path (useExpandedView's requestEscape), so a confirm card blocks it as it blocks
   * Escape on the page; without it, onCollapse.
   */
  onEscape?: () => void;
  /** The title heading, so "Go to it" can focus it. */
  headerRef?: Ref<HTMLHeadingElement>;
  /** PR 6 (spec 08 S10): where a sandbox view's pending ask goes on Send; none disables Send. */
  ask?: ViewHost["ask"];
  /** Fixture seam (PR 6): the sandbox view of this surface id shows this request at mount. */
  initialRequest?: { surfaceId: string; request: { kind: "ask"; text: string } };
  /**
   * Gallery seam only (the sandbox harness and the replay page, which drive SandboxFrame
   * with their own server stub and log its fallback reasons): drawn in the body in place of
   * SurfaceHost. Product code never passes it.
   */
  children?: ReactNode;
}

export function ViewFrame({
  chain,
  onIntent,
  onPrepSettled,
  onFallback,
  onSteer,
  reactiveState,
  onReactiveStateChange,
  expanded,
  canvasDocked = false,
  onExpand,
  onCollapse,
  onEscape,
  headerRef,
  ask,
  initialRequest,
  children,
}: ViewFrameProps) {
  const shown = chain.surface;
  // The requests element goes to the renderer through state, so a sandbox frame portals its
  // chip there once the element exists.
  const [requestsEl, setRequestsEl] = useState<HTMLDivElement | null>(null);
  const escape = onEscape ?? onCollapse;
  const askSink = ask ?? null;
  const isOpen = expanded || canvasDocked;
  const host = useMemo<ViewHost>(
    () => ({ requestsEl, expanded: isOpen, onEscape: isOpen ? escape : () => {}, ask: askSink }),
    [requestsEl, isOpen, escape, askSink],
  );
  // The fade. State adjusted during render.
  const [prevExpanded, setPrevExpanded] = useState(expanded);
  const [fade, setFade] = useState<Fade>(null);
  if (prevExpanded !== expanded) {
    setPrevExpanded(expanded);
    setFade(expanded ? "open" : prefersReducedMotion() ? null : "close");
  }
  useEffect(() => {
    if (fade !== "close") return;
    const timer = window.setTimeout(() => setFade(null), CLOSE_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [fade]);
  const sectionRef = useRef<HTMLElement>(null);
  const title = viewTitle(shown);

  // Focus follows the change (spec 08 S6.3): Close on expand, the same button (now Expand)
  // on collapse.
  const wasExpanded = useRef<boolean | null>(null);
  useEffect(() => {
    const before = wasExpanded.current;
    wasExpanded.current = expanded;
    const button = sectionRef.current?.querySelector<HTMLButtonElement>(".rf-view__expand");
    if (!button) return;
    if (before === null) {
      const active = document.activeElement;
      if (expanded && (active === null || active === document.body)) button.focus({ preventScroll: true });
      return;
    }
    if (before !== expanded) focusInPage(button);
  }, [expanded]);

  return (
    <section
      ref={sectionRef}
      className="rf-view"
      data-chain-id={chain.chainId}
      data-variant={shown.variant}
      data-expanded={expanded ? "true" : undefined}
      data-canvas-docked={canvasDocked ? "true" : undefined}
      data-fade={fade ?? undefined}
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded ? "false" : undefined}
      aria-label={expanded ? `Expanded view: ${title}` : `View: ${title}`}
    >
      <header className="rf-view__header">
        <div className="rf-view__heading">
          <h3 ref={headerRef} className="rf-view__title" tabIndex={-1}>
            {title}
          </h3>
          {showsDegradedCaption(shown) && <p className="rf-view__caption">{DEGRADED_CAPTION}</p>}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="rf-view__expand"
          aria-expanded={isOpen}
          aria-label={isOpen ? CLOSE_LABEL : `Expand view: ${title}`}
          onClick={isOpen ? onCollapse : onExpand}
        >
          {isOpen ? CLOSE_TEXT : EXPAND_TEXT}
        </Button>
      </header>
      <div className="rf-view__body">
        <ViewHostContext.Provider value={host}>
          {children ?? (
            <SurfaceHost
              key={shown.id}
              surface={shown}
              onIntent={onIntent}
              onPrepSettled={onPrepSettled}
              onFallback={onFallback}
              onSteer={onSteer}
              liftedState={reactiveState}
              onLiftedStateChange={onReactiveStateChange}
              initialRequest={initialRequest?.surfaceId === shown.id ? initialRequest.request : undefined}
            />
          )}
        </ViewHostContext.Provider>
      </div>
      <div ref={setRequestsEl} className="rf-view__requests" />
      {shown.hostActions && shown.hostActions.length > 0 && (
        <div className="rf-view__host-actions" role="group" aria-label={`Actions for ${title}`}>
          {shown.hostActions.map((a, idx) => (
            <Button
              key={`${shown.id}:ha:${idx}`}
              variant="outline"
              size="sm"
              onClick={() => onIntent(shown.id, a.intent, "host")}
            >
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
