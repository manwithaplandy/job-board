"use client";

// The workspace on the client (spec 10 S11): the workspace and memo the pane shows, which tab is
// active, which tabs and elements carry a marker, and the reload that keeps them current. Nothing
// here renders; the pane reads this state.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { loadWorkspaceAction, type WorkspaceLoad } from "@/app/actions/agent";
import type { BlockRows } from "@/components/agent/blocks/types";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import type { HostWorkspace } from "@/lib/agent/workspace/host";
import { diffWorkspace } from "./diff";
import { dropAgentSetKeys, effectiveTabState, recordUserChange } from "./tabState";

export interface WorkspaceState {
  workspace: HostWorkspace | null;
  memo: BlockRows["memo"] | null;
  activeTabId: string | null;
  /** By the user: shows the tab and clears its mark. */
  selectTab(id: string): void;
  /** A receipt's Show: selects the tab. Scrolling to the elements is the pane's job; see `shown`. */
  showElement(tabId: string | null, elementIds: string[]): void;
  /** The last Show, for the pane to scroll to. `request` changes on every call, so a repeat is seen. */
  shown: { tabId: string | null; elementIds: string[]; request: number } | null;
  markedTabIds: string[];
  /** Added and changed elements since the turn started. */
  updatedElementIds: string[];
  /**
   * Each tab's reactive state for its native elements, by tab id: `tab.state` with the user's own
   * changes over it (spec 10 S11 "User state wins"). A key the user changed keeps their value across
   * reloads unless an accepted edit set that key for the tab (`set_tab_state`).
   */
  tabStates: Record<string, ReactiveSurfaceState>;
  /** A change by hand to a tab's reactive state, from one of its native elements. */
  changeTabState(tabId: string, patch: Partial<ReactiveSurfaceState>): void;
  startTurn(): void;
  hidden: boolean;
  setHidden(v: boolean): void;
  loadError: boolean;
  /** A reload is in flight or queued. It never opens the pane by itself (final review C1): every focus and turn end reloads. */
  refreshing: boolean;
  /**
   * Reads the workspace again. Single flight with one trailing run: while a load is in flight,
   * every further call shares one queued load that starts when it ends (so it reads after the
   * write that prompted the call), and resolves with that load's answer. Resolves true when the
   * answer was applied, false when it failed or was discarded (a lower rev). If a document
   * surface is supplied, it must still be current after the load. Never rejects.
   */
  refresh(expectedDocumentSurface?: string): Promise<boolean>;
}

interface Core {
  workspace: HostWorkspace | null;
  memo: BlockRows["memo"] | null;
  activeTabId: string | null;
  markedTabIds: string[];
  updatedElementIds: string[];
  shown: WorkspaceState["shown"];
  /** The keys of each tab's reactive state the user changed by hand, by tab id. */
  userStates: Record<string, ReactiveSurfaceState>;
}

type Action =
  | { type: "loaded"; load: WorkspaceLoad }
  | { type: "select"; id: string }
  | { type: "show"; tabId: string | null; elementIds: string[] }
  | { type: "tabState"; tabId: string; patch: Partial<ReactiveSurfaceState> }
  | { type: "startTurn" };

const hasTab = (w: HostWorkspace | null, id: string | null): boolean => id !== null && !!w?.tabs.some((t) => t.id === id);
const without = (ids: string[], id: string) => ids.filter((x) => x !== id);

function initialCore({ workspace, memo }: WorkspaceLoad): Core {
  const focus = workspace && hasTab(workspace, workspace.focusTabId) ? workspace.focusTabId : (workspace?.tabs[0]?.id ?? null);
  return { workspace, memo, activeTabId: focus, markedTabIds: [], updatedElementIds: [], shown: null, userStates: {} };
}

/**
 * Whether a load's answer is applied over the workspace the page holds: the one rule, used by the
 * reducer and by refresh's answer. A load never moves the workspace backwards (a lower rev; a
 * projection has rev 0, so an equal rev is allowed) and never empties it. No workspace read while
 * there is none agrees with the page, so it counts as applied.
 */
export function loadApplies(current: HostWorkspace | null, next: HostWorkspace | null): boolean {
  if (next === null) return current === null;
  return current === null || next.rev >= current.rev;
}

function applyLoad(core: Core, { workspace: next, memo }: WorkspaceLoad): Core {
  if (!next || !loadApplies(core.workspace, next)) return { ...core, memo: next ? core.memo : memo };
  const diff = diffWorkspace(core.workspace, next);
  const tabIds = next.tabs.map((t) => t.id);

  let activeTabId = core.activeTabId;
  if (activeTabId === null) activeTabId = initialCore({ workspace: next, memo }).activeTabId;
  else if (diff.addedTabIds.length > 0) activeTabId = diff.addedTabIds[diff.addedTabIds.length - 1];
  else if (!tabIds.includes(activeTabId)) activeTabId = tabIds[0] ?? null;

  const markedTabIds = [...new Set([...core.markedTabIds, ...diff.changedTabIds])].filter((id) => tabIds.includes(id) && id !== activeTabId);
  const updatedElementIds = [...new Set([...core.updatedElementIds, ...diff.changedElementIds])];
  return { ...core, workspace: next, memo, activeTabId, markedTabIds, updatedElementIds, userStates: keepUserStates(core, next) };
}

/**
 * The user's keys once `next` is applied: a removed tab's go, and a key whose stored value changed
 * for its tab (the edit set it) is dropped so the agent's value shows. A tab id that was removed and
 * added again in between is the same tab here.
 */
function keepUserStates(core: Core, next: HostWorkspace): Record<string, ReactiveSurfaceState> {
  const before = new Map((core.workspace?.tabs ?? []).map((t) => [t.id, t.state]));
  const kept: Record<string, ReactiveSurfaceState> = {};
  for (const tab of next.tabs) {
    if (!Object.hasOwn(core.userStates, tab.id)) continue;
    const user = dropAgentSetKeys(core.userStates[tab.id], before.get(tab.id), tab.state);
    if (user) kept[tab.id] = user;
  }
  return kept;
}

function reduce(core: Core, action: Action): Core {
  switch (action.type) {
    case "loaded":
      return applyLoad(core, action.load);
    case "select":
      if (!hasTab(core.workspace, action.id)) return core;
      return { ...core, activeTabId: action.id, markedTabIds: without(core.markedTabIds, action.id) };
    case "show": {
      const request = (core.shown?.request ?? 0) + 1;
      const shown = { tabId: action.tabId, elementIds: action.elementIds, request };
      if (!hasTab(core.workspace, action.tabId)) return { ...core, shown };
      return { ...core, shown, activeTabId: action.tabId, markedTabIds: without(core.markedTabIds, action.tabId ?? "") };
    }
    case "tabState": {
      const tab = core.workspace?.tabs.find((t) => t.id === action.tabId);
      if (!tab) return core;
      const user = Object.hasOwn(core.userStates, tab.id) ? core.userStates[tab.id] : undefined;
      const shown = effectiveTabState(tab.state, user);
      return { ...core, userStates: { ...core.userStates, [tab.id]: recordUserChange(shown, user, action.patch) } };
    }
    case "startTurn":
      return core.updatedElementIds.length === 0 ? core : { ...core, updatedElementIds: [] };
  }
}

/** The window regaining focus reloads at most this often, across `focus` and `visibilitychange` together. */
export const FOCUS_RELOAD_MS = 5_000;

export function useWorkspace({
  threadId,
  initial,
  initialMarkedTabIds,
  load = loadWorkspaceAction,
}: {
  threadId: string;
  initial: WorkspaceLoad;
  /** Gallery seam only: these tabs start marked, as if changed while another tab showed. The active tab never is. */
  initialMarkedTabIds?: readonly string[];
  /**
   * Reads the thread's workspace for every reload (refresh, the focus reload, the mount retry),
   * with loadWorkspaceAction's contract: null is a failed read, and a rejection counts as one.
   * Defaults to loadWorkspaceAction. A page with no session, such as the sandbox harness, passes
   * its own so the reloads still run there without the server action. Pass a stable function: a
   * new one makes a new `refresh`.
   */
  load?: (threadId: string) => Promise<WorkspaceLoad | null>;
}): WorkspaceState {
  const [core, dispatch] = useReducer(reduce, initial, (load: WorkspaceLoad): Core => {
    const core = initialCore(load);
    const marked = (initialMarkedTabIds ?? []).filter((id) => hasTab(core.workspace, id) && id !== core.activeTabId);
    return marked.length === 0 ? core : { ...core, markedTabIds: [...new Set(marked)] };
  });
  const [hidden, setHidden] = useState(false);
  // A failed read on the page is a load failure, not "no workspace" (F2): it starts with the
  // failure line and Retry, and is retried once on mount below.
  const [initialFailed] = useState(initial.failed === true);
  const [loadError, setLoadError] = useState(initialFailed);
  // In flight or queued: true from the first call of a run until its last queued load is applied.
  const [busy, setBusy] = useState(false);
  const issued = useRef(0);
  const applied = useRef(0);
  // The workspace the reducer holds, as the loads have left it: refresh's answer is decided by
  // loadApplies against it, the same rule and the same sequence of loads the reducer sees.
  const held = useRef<HostWorkspace | null>(initial.workspace);
  // Single flight with one trailing run: the load in flight, and the one load queued behind it
  // that every call made meanwhile shares.
  const running = useRef<Promise<boolean> | null>(null);
  const queued = useRef<{ promise: Promise<boolean>; resolve: (applied: boolean) => void } | null>(null);

  const reload = useCallback((): Promise<boolean> => {
    /** One read, applied unless an answer issued later was applied first. Never rejects. */
    const loadOnce = async (): Promise<boolean> => {
      const request = ++issued.current;
      let answer: WorkspaceLoad | null = null;
      try {
        answer = await load(threadId);
      } catch {
        answer = null;
      }
      // An answer older than one already applied is dropped, failure included. With one load in
      // flight at a time this cannot happen for the hook's own calls; it stays as a guard.
      if (request < applied.current) return false;
      applied.current = request;
      if (!answer) {
        setLoadError(true);
        return false;
      }
      setLoadError(false);
      dispatch({ type: "loaded", load: answer });
      // True only when the reducer applies this answer; a discarded lower rev is false.
      const ok = loadApplies(held.current, answer.workspace);
      if (ok && answer.workspace !== null) held.current = answer.workspace;
      return ok;
    };
    /** Starts a load; when it ends, the queued load (if any) starts at once, in the same step. */
    const launch = (): Promise<boolean> => {
      const run = loadOnce().then((ok) => {
        const next = queued.current;
        queued.current = null;
        if (next) void launch().then(next.resolve);
        else {
          running.current = null;
          setBusy(false);
        }
        return ok;
      });
      running.current = run;
      return run;
    };
    if (running.current === null) {
      setBusy(true);
      return launch();
    }
    if (queued.current === null) {
      let resolve!: (applied: boolean) => void;
      const promise = new Promise<boolean>((r) => (resolve = r));
      queued.current = { promise, resolve };
    }
    return queued.current.promise;
  }, [threadId, load]);

  const refresh = useCallback((expectedDocumentSurface?: string) => {
    const result = reload();
    if (!expectedDocumentSurface) return result;
    // A save can finish before React has rendered the loaded workspace. Check
    // the applied head here, without starting another load or using a stale prop.
    return result.then((ok) => ok && !!held.current?.tabs.some((tab) =>
      tab.elements.some((e) => e.kind === "document" && e.surfaceId === expectedDocumentSurface && e.document !== null),
    ));
  }, [reload]);

  const retriedOnMount = useRef(false);
  useEffect(() => {
    if (!initialFailed || retriedOnMount.current) return;
    retriedOnMount.current = true;
    void refresh();
  }, [initialFailed, refresh]);

  // The window regaining focus (spec 10 S11): `focus` and `visibilitychange` to visible, since a tab
  // that was visible but not focused fires only the first. Never while hidden, never while a reload
  // is already in flight, and at most once every FOCUS_RELOAD_MS between them. An attempt that does
  // not reload does not use up the window.
  const lastFocusReload = useRef<number | null>(null);
  useEffect(() => {
    const onRegain = () => {
      if (document.visibilityState === "hidden" || running.current !== null) return;
      const now = Date.now();
      if (lastFocusReload.current !== null && now - lastFocusReload.current < FOCUS_RELOAD_MS) return;
      lastFocusReload.current = now;
      void refresh();
    };
    window.addEventListener("focus", onRegain);
    document.addEventListener("visibilitychange", onRegain);
    return () => {
      window.removeEventListener("focus", onRegain);
      document.removeEventListener("visibilitychange", onRegain);
    };
  }, [refresh]);

  const selectTab = useCallback((id: string) => dispatch({ type: "select", id }), []);
  const showElement = useCallback((tabId: string | null, elementIds: string[]) => dispatch({ type: "show", tabId, elementIds }), []);
  const startTurn = useCallback(() => dispatch({ type: "startTurn" }), []);
  const changeTabState = useCallback((tabId: string, patch: Partial<ReactiveSurfaceState>) => dispatch({ type: "tabState", tabId, patch }), []);
  const { workspace, userStates } = core;
  const tabStates = useMemo(() => {
    const states: Record<string, ReactiveSurfaceState> = {};
    for (const tab of workspace?.tabs ?? []) states[tab.id] = effectiveTabState(tab.state, Object.hasOwn(userStates, tab.id) ? userStates[tab.id] : undefined);
    return states;
  }, [workspace, userStates]);

  const { userStates: _userStates, ...shown } = core;
  return { ...shown, tabStates, changeTabState, selectTab, showElement, startTurn, hidden, setHidden, loadError, refreshing: busy, refresh };
}
