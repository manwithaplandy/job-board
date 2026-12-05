"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import type { HostWorkspaceElement } from "@/lib/agent/workspace/host";
import { Button } from "@/components/ui/Button";
import { TabList } from "@/components/ui/Navigation";
import { StreamingSurfacePreview } from "../StreamingSurfacePreview";
import type { ViewHost } from "../ViewHostContext";
import type { WorkspaceState } from "./useWorkspace";
import { WorkspaceElementView } from "./WorkspaceElementView";

export { ELEMENT_UPDATED } from "./WorkspaceElementView";

// The workspace pane (spec 10 S10.1, S11): the aside beside the conversation that holds every
// view of the thread, one tab each. One tab shows its label as the title; two or more show a tab
// list. A tab's panel mounts the first time it is shown and is only hidden after that, and Hide
// hides the whole aside, so no frame inside ever reloads. While a view is being written its
// preview shows here, and the header says the workspace is updating.

export const WORKSPACE_LABEL = "Workspace";
export const HIDE_WORKSPACE = "Hide";
export const SHOW_WORKSPACE = "Show workspace";
export const WORKSPACE_UPDATING = "Updating…";
export const WORKSPACE_LOAD_FAILED = "The workspace could not be loaded.";
export const WORKSPACE_RETRY = "Retry";

export const workspacePanelId = (tabId: string) => `rf-workspace-panel-${tabId}`;

function isPresentTool(name: string): name is "present" | "present_visual" {
  return name === "present" || name === "present_visual";
}

export interface WorkspacePaneProps {
  state: WorkspaceState;
  /** A present or present_visual part still being written in the working turn. */
  building: { toolName: string; input: unknown } | null;
  /** A present result is stored and the reload that brings its tab has not settled: the pane stays. */
  awaitingReload?: boolean;
  onIntent: (surfaceId: string, intent: ActionIntent, source: "host" | "frame") => void | Promise<boolean>;
  onPrepSettled: (surfaceId: string, jobId: string) => void;
  onFallback: (surfaceId: string) => void;
  onSteer: (prompt: string) => void;
  ask: ViewHost["ask"];
  /** Each tab's reactive state, by tab id, kept by the page. */
  reactiveStates: Record<string, ReactiveSurfaceState>;
  onReactiveStateChange(tabId: string, next: ReactiveSurfaceState): void;
  /** Fixture seam (PR 6): the sandbox view of this surface id shows this ask pending at mount. */
  initialRequest?: { surfaceId: string; request: { kind: "ask"; text: string } };
  /** Below 1100px while the chat pane shows: the pane is off screen (spec 10 S10.2). */
  inert?: boolean;
  /**
   * Gallery seam only (the sandbox harness, which drives SandboxFrame with its own server stub and
   * logs): an element's view frame body in place of SurfaceHost, or undefined for SurfaceHost.
   * Product code never passes it.
   */
  renderBody?: (element: HostWorkspaceElement) => ReactNode;
}

export function WorkspacePane({
  state,
  building,
  awaitingReload = false,
  onIntent,
  onPrepSettled,
  onFallback,
  onSteer,
  ask,
  reactiveStates,
  onReactiveStateChange,
  initialRequest,
  inert = false,
  renderBody,
}: WorkspacePaneProps) {
  const titleId = useId();
  const tabs = state.workspace?.tabs ?? [];
  const active = state.activeTabId;

  // The tabs whose panel has been shown. State adjusted during render, so the panel mounts in
  // the same commit as the selection.
  const [mounted, setMounted] = useState<readonly string[]>(() => (active ? [active] : []));
  if (active !== null && !mounted.includes(active)) setMounted([...mounted, active]);

  // A receipt's Show: scroll its first element into view once its panel is shown. Focus stays
  // where it is (spec 10 S11).
  const asideRef = useRef<HTMLElement>(null);
  const shownRequest = useRef(state.shown?.request ?? 0);
  const shown = state.shown;
  useEffect(() => {
    if (!shown || shown.request === shownRequest.current) return;
    shownRequest.current = shown.request;
    const first = shown.elementIds[0];
    if (!first) return;
    const target = [...(asideRef.current?.querySelectorAll<HTMLElement>(".rf-workspace__element") ?? [])].find((el) => el.dataset.elementId === first);
    if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
  }, [shown]);

  // Kept mounted while a reload is due, in flight or has failed, so a thread's first view does not
  // drop the pane between its preview and its tab, and a failed load can say so with Retry.
  if (tabs.length === 0 && building === null && !awaitingReload && !state.refreshing && !state.loadError) return null;

  const single = tabs.length < 2;
  const title = tabs.length === 1 ? tabs[0].label : WORKSPACE_LABEL;
  const previewTool = building && isPresentTool(building.toolName) ? building.toolName : "present";

  return (
    <aside ref={asideRef} className="rf-workspace" aria-label={WORKSPACE_LABEL} hidden={state.hidden} inert={inert}>
      <header className="rf-workspace__header">
        {single ? (
          <h3 id={titleId} className="rf-workspace__title">
            {title}
          </h3>
        ) : (
          <TabList
            label={WORKSPACE_LABEL}
            className="rf-workspace__tabs"
            items={tabs.map((t) => ({ id: t.id, label: t.label, marked: state.markedTabIds.includes(t.id) }))}
            value={active ?? ""}
            onChange={state.selectTab}
            panelId={workspacePanelId}
          />
        )}
        <div className="rf-workspace__status">
          {/* Only the text is the live region; Retry sits beside it. */}
          <span className={state.loadError ? "rf-workspace__status-text rf-workspace__status-text--error" : "rf-workspace__status-text"} role="status">
            {state.loadError ? WORKSPACE_LOAD_FAILED : building !== null ? WORKSPACE_UPDATING : ""}
          </span>
          {state.loadError && (
            <Button variant="outline" size="sm" onClick={() => void state.refresh()}>
              {WORKSPACE_RETRY}
            </Button>
          )}
        </div>
        <Button variant="ghost" size="sm" className="rf-workspace__hide" onClick={() => state.setHidden(true)}>
          {HIDE_WORKSPACE}
        </Button>
      </header>
      {building !== null && (
        <div className="rf-workspace__building">
          <StreamingSurfacePreview toolName={previewTool} input={building.input} />
        </div>
      )}
      {tabs
        .filter((t) => mounted.includes(t.id))
        .map((tab) => (
          <div
            key={tab.id}
            id={workspacePanelId(tab.id)}
            className="rf-workspace__panel rf-scroll"
            role="tabpanel"
            aria-labelledby={single ? titleId : `tab-${tab.id}`}
            hidden={tab.id !== active}
            data-tab-id={tab.id}
          >
            {tab.elements.map((element) => (
              <WorkspaceElementView
                key={element.id}
                element={element}
                updated={state.updatedElementIds.includes(element.id)}
                onIntent={onIntent}
                onPrepSettled={onPrepSettled}
                onFallback={onFallback}
                onSteer={onSteer}
                ask={ask}
                reactiveState={reactiveStates[tab.id]}
                onReactiveStateChange={(next) => onReactiveStateChange(tab.id, next)}
                initialRequest={initialRequest}
                body={renderBody?.(element)}
              />
            ))}
          </div>
        ))}
    </aside>
  );
}
