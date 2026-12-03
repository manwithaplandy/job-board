"use client";

import type { RefObject } from "react";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { HostChain } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { DEGRADED_CAPTION, showsDegradedCaption, SurfaceHost } from "./SurfaceHost";
import { viewTitle } from "./ViewFrame";

export interface CanvasPaneProps {
  chain: HostChain;
  onClose: () => void;
  onIntent: (surfaceId: string, intent: ActionIntent, source: "host" | "frame") => void;
  onPrepSettled: (surfaceId: string, jobId: string) => void;
  onFallback?: (surfaceId: string) => void;
  onSteer?: (prompt: string) => void;
  reactiveState?: ReactiveSurfaceState;
  onReactiveStateChange?: (next: ReactiveSurfaceState) => void;
  /** Slot measured by useSandboxCanvasDock when docking a sandbox iframe without reparenting. */
  sandboxSlotRef: RefObject<HTMLDivElement | null>;
}

/**
 * Sticky right-hand Split-Pane Canvas for desktop viewports (>= 1100px, Spec 09 S6).
 * Renders Reactive Native / blocks / tree surfaces directly with shared lifted state,
 * or provides a measured dock slot for sandbox iframes so they never reload.
 */
export function CanvasPane({
  chain,
  onClose,
  onIntent,
  onPrepSettled,
  onFallback,
  onSteer,
  reactiveState,
  onReactiveStateChange,
  sandboxSlotRef,
}: CanvasPaneProps) {
  const shown = chain.surface;
  const title = viewTitle(shown);
  const isSandbox = shown.view.kind === "sandbox";

  return (
    <aside className="rf-agent-canvas" aria-label={`Canvas: ${title}`} data-chain-id={chain.chainId} data-canvas-kind={shown.view.kind}>
      {isSandbox ? (
        <div ref={sandboxSlotRef} className="rf-agent-canvas__sandbox-slot" aria-hidden="true" />
      ) : (
        <div className="rf-agent-canvas__card">
          <header className="rf-agent-canvas__header">
            <div className="rf-agent-canvas__heading">
              <Icon name="panel-right" size={16} />
              <div>
                <h3 className="rf-agent-canvas__title">{title}</h3>
                {showsDegradedCaption(shown) && <p className="rf-view__caption">{DEGRADED_CAPTION}</p>}
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="Hide canvas pane">
              Close
            </Button>
          </header>
          <div className="rf-agent-canvas__body rf-scroll">
            <SurfaceHost
              key={shown.id}
              surface={shown}
              onIntent={onIntent}
              onPrepSettled={onPrepSettled}
              onFallback={onFallback}
              onSteer={onSteer}
              liftedState={reactiveState}
              onLiftedStateChange={onReactiveStateChange}
            />
          </div>
          {shown.hostActions && shown.hostActions.length > 0 && (
            <div className="rf-view__host-actions" role="group" aria-label={`Actions for ${title}`}>
              {shown.hostActions.map((a, idx) => (
                <Button
                  key={`${shown.id}:canvas-ha:${idx}`}
                  variant="outline"
                  size="sm"
                  onClick={() => onIntent(shown.id, a.intent, "host")}
                >
                  {a.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
