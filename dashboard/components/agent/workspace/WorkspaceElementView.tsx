"use client";

import type { ReactNode } from "react";
import { Text } from "@astryxdesign/core/Text";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import type { HostWorkspaceElement } from "@/lib/agent/workspace/host";
import { ViewFrame } from "../ViewFrame";
import type { ViewHost } from "../ViewHostContext";
import { LiveDocumentView } from "./LiveDocumentView";
import { NativeElement } from "./NativeElement";
import "./workspace-layout.css";

// One element of a workspace tab (spec 10 S11). The pane keys it by element id, never by row id,
// so an edit that swaps its row keeps this node, its scroll and its frame chrome; ViewFrame then
// remounts only the SurfaceHost inside. A stored element is a stored view in its ViewFrame; a native
// element (plan Task 3.5) is drawn by the app, from the workspace's live data.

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
  /** What a native element draws from and sends with; unused by a stored one. */
  native: Omit<Parameters<typeof NativeElement>[0], "element">;
  /** The conversation thread id, for interactive live document saves and comments. */
  threadId?: string | null;
  /** Reloads the workspace after a direct human edit or comment on a live document. */
  onRefreshWorkspace?: (expectedDocumentSurface?: string) => Promise<boolean>;
  /** True while the assistant is currently writing a reply. */
  agentBusy?: boolean;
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
  native,
  threadId = null,
  onRefreshWorkspace,
  agentBusy = false,
}: WorkspaceElementViewProps) {
  return (
    <div className="agent-ws-element" data-workspace-element data-element-id={element.id} data-updated={updated ? "true" : undefined}>
      {updated && (
        <Text as="p" type="supporting" weight="bold" color="accent" className="agent-ws-updated">
          {ELEMENT_UPDATED}
        </Text>
      )}
      {element.kind === "native" ? (
        <NativeElement element={element} {...native} />
      ) : element.kind === "document" ? (
        <LiveDocumentView
          threadId={threadId}
          element={element}
          onRefreshWorkspace={onRefreshWorkspace}
          onSteer={onSteer}
          agentBusy={agentBusy}
        />
      ) : (
        <ViewFrame
          surface={element.surface}
          title={element.title}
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
      )}
    </div>
  );
}
