"use client";

import { useMemo, useState, type ReactNode, type Ref } from "react";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { surfaceTitle } from "@/lib/agent/surfaces/surfaceTitle";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { DEGRADED_CAPTION, showsDegradedCaption, SurfaceHost } from "./SurfaceHost";
import { ViewHostContext, type ViewHost } from "./ViewHostContext";
import "./workspace/workspace-layout.css";

// The view frame (spec 08 S5; spec 10 plan Task 1.5): the chrome of a stored view inside a
// workspace element. It owns the title, the host-rendered action bar, and for a sandbox view the
// region its ask chip portals into (ViewHostContext). The element that holds it is keyed by
// element id, so an update keeps this <section> and swaps only the SurfaceHost inside it. There
// is no Expand any more: the workspace pane is where a view is seen at size.

/**
 * Focuses a control in this page, also when focus is inside a view's sandbox iframe (an
 * Escape pressed in the frame). Chromium and WebKit move focus out of the frame on
 * element.focus() alone; Firefox keeps the frame's browsing context focused, so the page's
 * activeElement stays the iframe. Blurring the iframe gives focus back to this document,
 * and focusing the window makes it the focused browsing context, before the control takes
 * focus. With focus already in the page this is a plain focus.
 */
export function focusInPage(el: HTMLElement): void {
  const active = document.activeElement;
  if (active instanceof HTMLIFrameElement) {
    active.blur();
    window.focus();
  }
  el.focus({ preventScroll: true });
}

/** The heading of a view: its displayed title (the one its tab is labelled with) when it has one, else "View". */
export function viewTitle(surface: HostSurface): string {
  return surfaceTitle(surface) ?? "View";
}

export interface ViewFrameProps {
  surface: HostSurface;
  /**
   * The heading, when the caller holds one: a workspace element's own title, which a rename changes
   * without touching the row (spec S7.1). Left out or empty, the row's title (`viewTitle`).
   */
  title?: string;
  onIntent: (surfaceId: string, intent: ActionIntent, source: "host" | "frame") => void | Promise<boolean>;
  onPrepSettled: (surfaceId: string, jobId: string) => void;
  onFallback?: (surfaceId: string) => void;
  onSteer?: (prompt: string) => void;
  /** Optional controlled state for Reactive Native surfaces (kept per tab by the page). */
  reactiveState?: ReactiveSurfaceState;
  onReactiveStateChange?: (next: ReactiveSurfaceState) => void;
  /** The title heading. */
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

const NOOP = () => {};

export function ViewFrame({
  surface: shown,
  title: givenTitle,
  onIntent,
  onPrepSettled,
  onFallback,
  onSteer,
  reactiveState,
  onReactiveStateChange,
  headerRef,
  ask,
  initialRequest,
  children,
}: ViewFrameProps) {
  // The requests element goes to the renderer through state, so a sandbox frame portals its
  // chip there once the element exists.
  const [requestsEl, setRequestsEl] = useState<HTMLDivElement | null>(null);
  const askSink = ask ?? null;
  // A frame is never expanded now, so a sandbox frame's in-frame Escape does nothing.
  const host = useMemo<ViewHost>(() => ({ requestsEl, expanded: false, onEscape: NOOP, ask: askSink }), [requestsEl, askSink]);
  const title = givenTitle || viewTitle(shown);

  return (
    <section className="agent-view" data-view data-variant={shown.variant} aria-label={`View: ${title}`}>
      <Card padding={4} className="agent-view-card">
        {/* A plain group, not a header: a view frame is no banner landmark. */}
        <div className="agent-view-heading">
          <Heading level={3} ref={headerRef} className="agent-view-title" tabIndex={-1} data-view-part="title">
            {title}
          </Heading>
          {showsDegradedCaption(shown) && (
            <Text as="p" type="supporting" color="secondary">
              {DEGRADED_CAPTION}
            </Text>
          )}
        </div>
        <div className="agent-view-body" data-view-part="body">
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
        <div ref={setRequestsEl} className="agent-view-requests" data-view-part="requests" />
        {shown.hostActions && shown.hostActions.length > 0 && (
          <HStack gap={2} wrap="wrap" align="center" className="agent-view-actions" role="group" aria-label={`Actions for ${title}`}>
            {shown.hostActions.map((a, idx) => (
              <Button key={`${shown.id}:ha:${idx}`} variant="secondary" size="sm" label={a.label} onClick={() => onIntent(shown.id, a.intent, "host")} />
            ))}
          </HStack>
        )}
      </Card>
    </section>
  );
}
