"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ActionIntent } from "@/lib/agent/actions/intents";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import type { HostWorkspaceElement } from "@/lib/agent/workspace/host";
import { Button } from "@/components/ui/Button";
import { TabList } from "@/components/ui/Navigation";
import { pendingTabsOf, StreamingSurfacePreview, type PreviewToolName } from "../StreamingSurfacePreview";
import type { ViewHost } from "../ViewHostContext";
import type { WorkspaceState } from "./useWorkspace";
import { WorkspaceElementView } from "./WorkspaceElementView";

export { ELEMENT_UPDATED } from "./WorkspaceElementView";

// The workspace pane (spec 10 S10.1, S11): the aside beside the conversation that holds every
// view of the thread, one tab each. One tab shows its label as the title; two or more show a tab
// list. A tab's panel mounts the first time it is shown and is only hidden after that, and Hide
// hides the whole aside, so no frame inside ever reloads. While a view is being written its
// preview shows here, and the header says the workspace is updating. While an edit_workspace call
// streams (spec 10 S7.7), each tab it adds shows as a pending tab once its label has arrived, and
// the skeleton shows only when there is no workspace yet: content changes only when the stored
// version has loaded.

export const WORKSPACE_LABEL = "Workspace";
export const HIDE_WORKSPACE = "Hide";
export const SHOW_WORKSPACE = "Show workspace";
export const WORKSPACE_UPDATING = "Updating…";
export const WORKSPACE_LOAD_FAILED = "The workspace could not be loaded.";
export const WORKSPACE_RETRY = "Retry";

export const workspacePanelId = (tabId: string) => `rf-workspace-panel-${tabId}`;

function isPreviewTool(name: string): name is PreviewToolName {
  return name === "present" || name === "present_visual" || name === "edit_workspace";
}

export interface WorkspacePaneProps {
  state: WorkspaceState;
  /** A present, present_visual or edit_workspace part still being written in the working turn. */
  building: { toolName: string; input: unknown } | null;
  /** A present result is stored and the reload that brings its tab has not settled: the pane stays. */
  awaitingReload?: boolean;
  /**
   * A failed read the pane should report, with Retry. The page passes it only when it expects a
   * workspace (final review C1); without it, the hook's own `loadError`.
   */
  loadFailed?: boolean;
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
  loadFailed = state.loadError,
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

  // Kept mounted while a stored view's reload is due or has failed, so a thread's first view does not
  // drop the pane between its preview and its tab, and a failed load can say so with Retry. A reload
  // in flight alone never mounts it (final review C1).
  if (tabs.length === 0 && building === null && !awaitingReload && !loadFailed) return null;

  const editing = building?.toolName === "edit_workspace";
  const pending = editing ? pendingTabsOf(building.input) : [];
  const items = [
    ...tabs.map((t) => ({ id: t.id, label: t.label, marked: state.markedTabIds.includes(t.id) })),
    ...pending.map((p) => ({ id: p.id, label: p.label, pending: true })),
  ];
  const single = items.length < 2;
  const title = items.length === 1 ? items[0].label : WORKSPACE_LABEL;
  const previewTool = building && isPreviewTool(building.toolName) ? building.toolName : "present";
  // An edit streaming over a workspace that shows changes nothing until it is stored and loaded.
  const showSkeleton = building !== null && (!editing || tabs.length === 0);
  const workspace = state.workspace;
  const workspaceId = workspace?.surfaceId ?? null;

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
            items={items}
            value={active ?? ""}
            onChange={state.selectTab}
            panelId={workspacePanelId}
          />
        )}
        <div className="rf-workspace__status">
          {/* Only the text is the live region; Retry sits beside it. */}
          <span className={loadFailed ? "rf-workspace__status-text rf-workspace__status-text--error" : "rf-workspace__status-text"} role="status">
            {loadFailed ? WORKSPACE_LOAD_FAILED : building !== null ? WORKSPACE_UPDATING : ""}
          </span>
          {loadFailed && (
            <Button variant="outline" size="sm" onClick={() => void state.refresh()}>
              {WORKSPACE_RETRY}
            </Button>
          )}
        </div>
        <Button variant="ghost" size="sm" className="rf-workspace__hide" onClick={() => state.setHidden(true)}>
          {HIDE_WORKSPACE}
        </Button>
      </header>
      {showSkeleton && (
        <div className="rf-workspace__building">
          <StreamingSurfacePreview toolName={previewTool} input={building.input} />
        </div>
      )}
      {workspace !== null &&
        tabs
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
                  // In a stored workspace a legacy reactive view reads and writes the tab's merged state,
                  // as the tab's native elements do (S11, stage 3 review F6); a projection keeps the
                  // page's per-tab map, seeded from the row.
                  reactiveState={workspaceId === null ? reactiveStates[tab.id] : (state.tabStates[tab.id] ?? {})}
                  onReactiveStateChange={(next) =>
                    workspaceId === null ? onReactiveStateChange(tab.id, next) : state.changeTabState(tab.id, next)
                  }
                  initialRequest={initialRequest}
                  body={renderBody?.(element)}
                  native={{
                    gathered: workspace.gathered,
                    rows: workspace.rows,
                    state: state.tabStates[tab.id] ?? {},
                    initialState: tab.state,
                    onStateChange: (patch) => state.changeTabState(tab.id, patch),
                    // A native element's press is sent for the workspace head's row (S11).
                    onIntent: (intent) => (workspaceId === null ? undefined : onIntent(workspaceId, intent, "host")),
                    onSteer,
                  }}
                />
              ))}
            </div>
          ))}
    </aside>
  );
}
