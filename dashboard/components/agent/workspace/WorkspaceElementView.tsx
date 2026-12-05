"use client";

import type { ReactNode } from "react";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import type { HostWorkspaceElement } from "@/lib/agent/workspace/host";
import { ViewFrame } from "../ViewFrame";
import type { ViewHost } from "../ViewHostContext";

// One element of a workspace tab (spec 10 S11). The pane keys it by element id, never by row id,
// so an edit that swaps its row keeps this node, its scroll and its frame chrome; ViewFrame then
// remounts only the SurfaceHost inside. A stored element is a stored view in its ViewFrame.

export const ELEMENT_UPDATED = "Updated";

export interface WorkspaceElementViewProps {
  element: HostWorkspaceElement;
  /** Added or changed since the turn started: carries the Updated marker. */
  updated: boolean;
  onIntent: (surfaceId: string, intent: ActionIntent, source: "host" | "frame") => void | Promise<boolean>;
  onPrepSettled: (surfaceId: string, jobId: string) => void;
  onFallback: (surfaceId: string) => void;
  onSteer: (prompt: string) => void;
  ask: ViewHost["ask"];
  reactiveState: ReactiveSurfaceState | undefined;
  onReactiveStateChange: (next: ReactiveSurfaceState) => void;
  /** Fixture seam (PR 6): the sandbox view of this surface id shows this ask pending at mount. */
  initialRequest?: { surfaceId: string; request: { kind: "ask"; text: string } };
  /** Gallery seam only (the sandbox harness): drawn in the view frame's body in place of SurfaceHost. */
  body?: ReactNode;
}

export function WorkspaceElementView({
  element,
  updated,
  onIntent,
  onPrepSettled,
  onFallback,
  onSteer,
  ask,
  reactiveState,
  onReactiveStateChange,
  initialRequest,
  body,
}: WorkspaceElementViewProps) {
  return (
    <div className="rf-workspace__element" data-element-id={element.id} data-updated={updated ? "true" : undefined}>
      {updated && <p className="rf-workspace__updated">{ELEMENT_UPDATED}</p>}
      <ViewFrame
        surface={element.surface}
        onIntent={onIntent}
        onPrepSettled={onPrepSettled}
        onFallback={onFallback}
        onSteer={onSteer}
        reactiveState={reactiveState}
        onReactiveStateChange={onReactiveStateChange}
        ask={ask}
        initialRequest={initialRequest}
      >
        {body}
      </ViewFrame>
    </div>
  );
}
