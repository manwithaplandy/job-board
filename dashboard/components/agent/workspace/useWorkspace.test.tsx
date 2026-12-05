// @vitest-environment jsdom
// useWorkspace (spec 10 S11): which tab is shown, what is marked, and that a slow or failed
// reload never moves the workspace backwards.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import type { HostWorkspace, HostWorkspaceElement, HostWorkspaceTab } from "@/lib/agent/workspace/host";
import type { WorkspaceLoad } from "@/app/actions/agent";

const loadWorkspaceAction = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/agent", () => ({ loadWorkspaceAction }));

import { useWorkspace } from "./useWorkspace";

const el = (id: string, surfaceId = `s-${id}`): HostWorkspaceElement => ({
  id,
  kind: "stored",
  type: "LegacyView",
  title: id,
  surface: { id: surfaceId } as HostSurface,
});
const tab = (id: string, elements: HostWorkspaceElement[] = [el(`${id}1`)]): HostWorkspaceTab => ({ id, label: id, elements });
const ws = (tabs: HostWorkspaceTab[], rev = 0, focusTabId: string | null = null): HostWorkspace =>
  ({ surfaceId: null, rev, focusTabId, tabs, gathered: {}, rows: {}, codeViewsEnabled: false, tabOfSurface: {} }) as unknown as HostWorkspace;
const load = (workspace: HostWorkspace | null): WorkspaceLoad => ({ workspace, memo: null });

function mount(initial: WorkspaceLoad) {
  return renderHook(() => useWorkspace({ threadId: "t1", initial }));
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

beforeEach(() => loadWorkspaceAction.mockReset());
afterEach(cleanup);

describe("initial state", () => {
  test("opens on the focus tab, or the first tab", () => {
    expect(mount(load(ws([tab("a"), tab("b")], 0, "b"))).result.current.activeTabId).toBe("b");
    expect(mount(load(ws([tab("a"), tab("b")]))).result.current.activeTabId).toBe("a");
    expect(mount(load(null)).result.current.activeTabId).toBeNull();
  });

  test("the gallery seam's initial marks keep known tabs other than the active one", () => {
    const { result } = renderHook(() =>
      useWorkspace({ threadId: "t1", initial: load(ws([tab("a"), tab("b"), tab("c")], 0, "c")), initialMarkedTabIds: ["b", "c", "gone"] }),
    );
    expect(result.current.activeTabId).toBe("c");
    expect(result.current.markedTabIds).toEqual(["b"]);
    act(() => result.current.selectTab("b"));
    expect(result.current.markedTabIds).toEqual([]);
  });
});

describe("refresh", () => {
  test("an added tab becomes active", async () => {
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a"), tab("b")], 1)));
    const { result } = mount(load(ws([tab("a")])));
    await act(() => result.current.refresh());
    expect(result.current.activeTabId).toBe("b");
    expect(result.current.markedTabIds).toEqual([]);
    expect(result.current.updatedElementIds).toEqual(["b1"]);
  });

  test("several added tabs show the last", async () => {
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a"), tab("b"), tab("c")], 1)));
    const { result } = mount(load(ws([tab("a")])));
    await act(() => result.current.refresh());
    expect(result.current.activeTabId).toBe("c");
  });

  test("a changed non-active tab is marked and the active tab does not move", async () => {
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a"), tab("b", [el("b1", "new")])], 1)));
    const { result } = mount(load(ws([tab("a"), tab("b")])));
    await act(() => result.current.refresh());
    expect(result.current.activeTabId).toBe("a");
    expect(result.current.markedTabIds).toEqual(["b"]);
    expect(result.current.updatedElementIds).toEqual(["b1"]);
  });

  test("a change to the active tab marks nothing", async () => {
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a", [el("a1", "new")]), tab("b")], 1)));
    const { result } = mount(load(ws([tab("a"), tab("b")])));
    await act(() => result.current.refresh());
    expect(result.current.activeTabId).toBe("a");
    expect(result.current.markedTabIds).toEqual([]);
  });

  test("a workspace arriving when there was none opens on its focus tab", async () => {
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a"), tab("b")], 0, "a")));
    const { result } = mount(load(null));
    await act(() => result.current.refresh());
    expect(result.current.activeTabId).toBe("a");
  });

  test("removing the active tab shows the first tab", async () => {
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a"), tab("c")], 1)));
    const { result } = mount(load(ws([tab("a"), tab("b"), tab("c")], 0, "b")));
    await act(() => result.current.refresh());
    expect(result.current.activeTabId).toBe("a");
  });

  test("the memo comes with the load", async () => {
    const memo = { id: "m" } as unknown as WorkspaceLoad["memo"];
    loadWorkspaceAction.mockResolvedValue({ workspace: ws([tab("a")], 1), memo });
    const { result } = mount(load(ws([tab("a")])));
    await act(() => result.current.refresh());
    expect(result.current.memo).toBe(memo);
  });

  test("a second call during a load queues exactly one trailing load and the queued callers get its result", async () => {
    const first = deferred<WorkspaceLoad>();
    const trailing = deferred<WorkspaceLoad>();
    loadWorkspaceAction.mockReturnValueOnce(first.promise).mockReturnValueOnce(trailing.promise);
    const { result } = mount(load(ws([tab("a")])));
    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    let p3!: Promise<boolean>;
    let p4!: Promise<boolean>;
    act(() => {
      p1 = result.current.refresh();
      p2 = result.current.refresh();
      p3 = result.current.refresh();
      p4 = result.current.refresh();
    });
    // Never more than one load in flight: the trailing load waits for the first to finish.
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
    expect(result.current.refreshing).toBe(true);
    await act(async () => {
      first.resolve(load(ws([tab("a"), tab("one")], 0)));
      await p1;
    });
    expect(await p1).toBe(true);
    expect(result.current.workspace?.tabs.map((t) => t.id)).toEqual(["a", "one"]);
    // The queued load starts after the first one finished, so it reads after the write that prompted the calls.
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(2);
    expect(result.current.refreshing).toBe(true);
    await act(async () => {
      trailing.resolve(load(ws([tab("a"), tab("two")], 0)));
      await p2;
    });
    expect(await Promise.all([p2, p3, p4])).toEqual([true, true, true]);
    expect(result.current.workspace?.tabs.map((t) => t.id)).toEqual(["a", "two"]);
    expect(result.current.refreshing).toBe(false);
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(2);
    // Idle again: the next call loads at once.
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a")], 0)));
    await act(() => result.current.refresh());
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(3);
  });

  test("a queued load that fails resolves its callers false, sets loadError and keeps the workspace", async () => {
    const first = deferred<WorkspaceLoad>();
    loadWorkspaceAction.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error("signed out"));
    const { result } = mount(load(ws([tab("a")])));
    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    act(() => {
      p1 = result.current.refresh();
      p2 = result.current.refresh();
    });
    await act(async () => {
      first.resolve(load(ws([tab("a"), tab("one")], 0)));
      await p2;
    });
    expect(await p1).toBe(true);
    expect(await p2).toBe(false);
    expect(result.current.loadError).toBe(true);
    expect(result.current.workspace?.tabs.map((t) => t.id)).toEqual(["a", "one"]);
  });

  test("a lower rev is ignored, an equal rev (projection over projection) is applied", async () => {
    const { result } = mount(load(ws([tab("a")], 3)));
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a"), tab("old")], 2)));
    await act(() => result.current.refresh());
    expect(result.current.workspace?.rev).toBe(3);
    expect(result.current.workspace?.tabs).toHaveLength(1);
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a"), tab("same")], 3)));
    await act(() => result.current.refresh());
    expect(result.current.workspace?.tabs).toHaveLength(2);
  });

  test("refresh resolves false when its answer is discarded (a lower rev, or no workspace over one) and true when applied", async () => {
    const { result } = mount(load(ws([tab("a")], 3)));
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a"), tab("old")], 2)));
    let answer: boolean | undefined;
    await act(async () => void (answer = await result.current.refresh()));
    expect(answer).toBe(false);
    expect(result.current.loadError).toBe(false);
    loadWorkspaceAction.mockResolvedValueOnce(load(null));
    await act(async () => void (answer = await result.current.refresh()));
    expect(answer).toBe(false);
    expect(result.current.workspace?.rev).toBe(3);
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a"), tab("new")], 4)));
    await act(async () => void (answer = await result.current.refresh()));
    expect(answer).toBe(true);
    // No workspace read while there is none is an answer that agrees with the page: applied.
    const empty = mount(load(null));
    loadWorkspaceAction.mockResolvedValueOnce(load(null));
    await act(async () => void (answer = await empty.result.current.refresh()));
    expect(answer).toBe(true);
  });

  test("a rejected action sets loadError and keeps the workspace; the next success clears it", async () => {
    const initial = ws([tab("a")]);
    const { result } = mount(load(initial));
    loadWorkspaceAction.mockRejectedValueOnce(new Error("signed out"));
    await act(() => result.current.refresh());
    expect(result.current.loadError).toBe(true);
    expect(result.current.workspace).toBe(initial);
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a")], 1)));
    await act(() => result.current.refresh());
    expect(result.current.loadError).toBe(false);
  });

  test("a null result is a failed refresh", async () => {
    const initial = ws([tab("a")]);
    const { result } = mount(load(initial));
    loadWorkspaceAction.mockResolvedValueOnce(null);
    await act(() => result.current.refresh());
    expect(result.current.loadError).toBe(true);
    expect(result.current.workspace).toBe(initial);
  });

  test("a failed load followed by a queued load that succeeds ends with loadError cleared", async () => {
    const first = deferred<WorkspaceLoad>();
    loadWorkspaceAction.mockReturnValueOnce(first.promise).mockResolvedValueOnce(load(ws([tab("a")], 1)));
    const { result } = mount(load(ws([tab("a")])));
    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    act(() => {
      p1 = result.current.refresh();
      p2 = result.current.refresh();
    });
    await act(async () => {
      first.reject(new Error("late"));
      await p2;
    });
    expect(await p1).toBe(false);
    expect(await p2).toBe(true);
    expect(result.current.loadError).toBe(false);
  });
});

// Stage 1 fix F2: a page whose workspace read failed says so (it is not "no workspace"), starts
// with the load failure and its Retry, and tries once more by itself on mount.
describe("a failed initial read", () => {
  test("starts with loadError set and retries once on mount; a success clears it and shows the workspace", async () => {
    const answer = deferred<WorkspaceLoad>();
    loadWorkspaceAction.mockReturnValueOnce(answer.promise);
    const { result } = mount({ workspace: null, memo: null, failed: true });
    expect(result.current.loadError).toBe(true);
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
    expect(loadWorkspaceAction).toHaveBeenCalledWith("t1");
    await act(async () => answer.resolve(load(ws([tab("a")]))));
    expect(result.current.loadError).toBe(false);
    expect(result.current.workspace?.tabs.map((t) => t.id)).toEqual(["a"]);
    expect(result.current.activeTabId).toBe("a");
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
  });

  test("a failed automatic retry keeps loadError; a read that succeeded with no workspace neither errs nor retries", async () => {
    loadWorkspaceAction.mockRejectedValueOnce(new Error("still down"));
    const failed = mount({ workspace: null, memo: null, failed: true });
    await act(async () => {});
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
    expect(failed.result.current.loadError).toBe(true);
    loadWorkspaceAction.mockReset();
    const empty = mount(load(null));
    expect(empty.result.current.loadError).toBe(false);
    expect(loadWorkspaceAction).not.toHaveBeenCalled();
  });
});

describe("selecting and marking", () => {
  async function withMarkedB() {
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a"), tab("b", [el("b1", "new")])], 1)));
    const hook = mount(load(ws([tab("a"), tab("b")])));
    await act(() => hook.result.current.refresh());
    expect(hook.result.current.markedTabIds).toEqual(["b"]);
    return hook;
  }

  test("selectTab shows the tab and clears its mark", async () => {
    const { result } = await withMarkedB();
    act(() => result.current.selectTab("b"));
    expect(result.current.activeTabId).toBe("b");
    expect(result.current.markedTabIds).toEqual([]);
  });

  test("selectTab ignores an unknown tab", () => {
    const { result } = mount(load(ws([tab("a")])));
    act(() => result.current.selectTab("zzz"));
    expect(result.current.activeTabId).toBe("a");
  });

  test("showElement selects the tab, clears its mark and records the elements", async () => {
    const { result } = await withMarkedB();
    act(() => result.current.showElement("b", ["b1"]));
    expect(result.current.activeTabId).toBe("b");
    expect(result.current.markedTabIds).toEqual([]);
    expect(result.current.shown).toMatchObject({ tabId: "b", elementIds: ["b1"] });
  });

  test("showElement with a null or unknown tab leaves the active tab", () => {
    const { result } = mount(load(ws([tab("a"), tab("b")])));
    act(() => result.current.showElement(null, ["x"]));
    act(() => result.current.showElement("zzz", ["x"]));
    expect(result.current.activeTabId).toBe("a");
  });

  test("startTurn clears the updated elements", async () => {
    const { result } = await withMarkedB();
    expect(result.current.updatedElementIds).toEqual(["b1"]);
    act(() => result.current.startTurn());
    expect(result.current.updatedElementIds).toEqual([]);
  });

  test("updated elements accumulate across refreshes until startTurn", async () => {
    const { result } = mount(load(ws([tab("a"), tab("b")])));
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a"), tab("b", [el("b1", "n1")])], 1)));
    await act(() => result.current.refresh());
    loadWorkspaceAction.mockResolvedValueOnce(load(ws([tab("a", [el("a1", "n2")]), tab("b", [el("b1", "n1")])], 2)));
    await act(() => result.current.refresh());
    expect(result.current.updatedElementIds).toEqual(["b1", "a1"]);
  });

  test("hidden is a plain flag", () => {
    const { result } = mount(load(null));
    expect(result.current.hidden).toBe(false);
    act(() => result.current.setHidden(true));
    expect(result.current.hidden).toBe(true);
  });
});

describe("focus", () => {
  const T0 = new Date("2026-12-04T10:00:00Z");
  let visibility: DocumentVisibilityState = "visible";
  const setVisibility = (v: DocumentVisibilityState) => {
    visibility = v;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    setVisibility("visible");
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    loadWorkspaceAction.mockResolvedValue(load(ws([tab("a")])));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const focus = () => act(async () => void window.dispatchEvent(new Event("focus")));
  const visible = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));

  test("a focus event alone reloads", async () => {
    mount(load(ws([tab("a")])));
    await focus();
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
  });

  test("a focus event then a visibilitychange within 5 seconds reload once; after 5 seconds, again", async () => {
    mount(load(ws([tab("a")])));
    await focus();
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    await visible();
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1_001));
    await visible();
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(2);
  });

  test("nothing reloads while the document is hidden, and a hidden attempt does not use up the window", async () => {
    mount(load(ws([tab("a")])));
    setVisibility("hidden");
    await focus();
    await visible();
    expect(loadWorkspaceAction).not.toHaveBeenCalled();
    setVisibility("visible");
    await visible();
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
  });

  test("no reload on focus while one is already in flight", async () => {
    const slow = deferred<WorkspaceLoad | null>();
    loadWorkspaceAction.mockReturnValueOnce(slow.promise);
    const { result } = mount(load(ws([tab("a")])));
    act(() => void result.current.refresh());
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    await focus();
    expect(loadWorkspaceAction).toHaveBeenCalledTimes(1);
    await act(async () => slow.resolve(load(ws([tab("a")]))));
  });

  test("the listeners are removed on unmount", async () => {
    const { unmount } = mount(load(ws([tab("a")])));
    unmount();
    await focus();
    expect(loadWorkspaceAction).not.toHaveBeenCalled();
  });
});

describe("an injected loader", () => {
  test("refresh, the focus reload and the mount retry read through it, never the server action", async () => {
    const loader = vi.fn(async (_threadId: string): Promise<WorkspaceLoad | null> => load(ws([tab("a"), tab("b")], 1)));
    const { result } = renderHook(() => useWorkspace({ threadId: "t1", initial: { workspace: null, memo: null, failed: true }, load: loader }));
    // The failed initial read's automatic retry.
    await act(async () => {});
    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenLastCalledWith("t1");
    expect(result.current.workspace?.tabs.map((t) => t.id)).toEqual(["a", "b"]);
    expect(result.current.loadError).toBe(false);
    await act(async () => void (await result.current.refresh()));
    expect(loader).toHaveBeenCalledTimes(2);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(loader).toHaveBeenCalledTimes(3);
    expect(loadWorkspaceAction).not.toHaveBeenCalled();
  });

  test("an answer at the same rev keeps the active tab, marks nothing and flags no element as updated", async () => {
    const loader = vi.fn(async (): Promise<WorkspaceLoad | null> => load(ws([tab("a"), tab("b")], 2, "b")));
    const { result } = renderHook(() => useWorkspace({ threadId: "t1", initial: load(ws([tab("a"), tab("b")], 2, "b")), load: loader }));
    expect(await act(() => result.current.refresh())).toBe(true);
    expect(result.current.activeTabId).toBe("b");
    expect(result.current.markedTabIds).toEqual([]);
    expect(result.current.updatedElementIds).toEqual([]);
    expect(result.current.loadError).toBe(false);
  });

  test("a null from it is a failed refresh, as from the server action", async () => {
    const loader = vi.fn(async (): Promise<WorkspaceLoad | null> => null);
    const { result } = renderHook(() => useWorkspace({ threadId: "t1", initial: load(ws([tab("a")])), load: loader }));
    expect(await act(() => result.current.refresh())).toBe(false);
    expect(result.current.loadError).toBe(true);
    expect(result.current.workspace?.tabs.map((t) => t.id)).toEqual(["a"]);
  });
});
