// @vitest-environment jsdom
// usePanes (spec 10 S10.2; plan Task 1.6): which pane shows below 1100px, the one history entry
// that the phone's Back closes, and the bookkeeping that keeps a programmatic back() from being
// read as the user's Back (Review Focus 3).
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PANE_HOOK, PENDING_BACK_MS, usePanes, type Pane } from "./usePanes";

let push: ReturnType<typeof vi.spyOn>;
let back: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // Start every test from a plain entry.
  window.history.replaceState(null, "");
  push = vi.spyOn(window.history, "pushState");
  // A real back() traverses asynchronously; the tests drive popstate themselves.
  back = vi.spyOn(window.history, "back").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Props = { enabled: boolean; initial?: Pane };

function mount(initialProps: Props = { enabled: true }) {
  const scrollerRef = { current: null };
  return renderHook(({ enabled, initial }: Props) => usePanes({ enabled, scrollerRef, initial }), { initialProps });
}

const popstate = (state: unknown) => act(() => void window.dispatchEvent(new PopStateEvent("popstate", { state })));

test("starts on the chat with no history entry", () => {
  expect(mount().result.current.pane).toBe("chat");
  expect(push).not.toHaveBeenCalled();
});

test("starting on the workspace below 1100px (the fixture) pushes its entry once, so Back returns to the chat", () => {
  const { result } = mount({ enabled: true, initial: "workspace" });
  expect(result.current.pane).toBe("workspace");
  expect(push).toHaveBeenCalledTimes(1);
  expect(window.history.state).toMatchObject({ rfPane: "workspace" });
});

test("entering the workspace pushes one history entry with the URL unchanged; a second setPane does not", () => {
  const before = window.location.href;
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  expect(result.current.pane).toBe("workspace");
  expect(push).toHaveBeenCalledTimes(1);
  expect(window.location.href).toBe(before);
  act(() => result.current.setPane("workspace"));
  expect(push).toHaveBeenCalledTimes(1);
});

test("popstate returns to the chat", () => {
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  popstate(null);
  expect(result.current.pane).toBe("chat");
  expect(back).not.toHaveBeenCalled();
});

test("returning to the chat goes back once when the workspace entry is on top", () => {
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  act(() => result.current.setPane("chat"));
  expect(result.current.pane).toBe("chat");
  expect(back).toHaveBeenCalledTimes(1);
  act(() => result.current.setPane("chat"));
  expect(back).toHaveBeenCalledTimes(1);
});

test("returning to the chat does not go back when the entry on top is not the workspace's", () => {
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  window.history.replaceState({ other: true }, "");
  act(() => result.current.setPane("chat"));
  expect(back).not.toHaveBeenCalled();
  expect(result.current.pane).toBe("chat");
});

test("a quick re-entry before the page's own back() lands restores the entry when that back() lands", () => {
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  act(() => result.current.setPane("chat"));
  // back() is asynchronous: history.state still holds the workspace entry it is about to leave,
  // and a push now would be lost when it lands (Chrome), so nothing is pushed yet.
  expect(window.history.state).toMatchObject({ rfPane: "workspace" });
  act(() => result.current.setPane("workspace"));
  expect(result.current.pane).toBe("workspace");
  expect(push).toHaveBeenCalledTimes(1);
  // The back() lands on the entry before the workspace's: the browser updates the state, then
  // fires popstate. That popstate is swallowed and the workspace entry is put back on top.
  window.history.replaceState(null, "");
  popstate(null);
  expect(result.current.pane).toBe("workspace");
  expect(push).toHaveBeenCalledTimes(2);
  expect(window.history.state).toMatchObject({ rfPane: "workspace" });
  // The user's next real Back is not swallowed and returns to the chat.
  popstate(null);
  expect(result.current.pane).toBe("chat");
});

test("Chat, Workspace, Chat before the first back() lands goes back once: a second back() would leave the page", () => {
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  act(() => {
    result.current.setPane("chat");
    result.current.setPane("workspace");
    result.current.setPane("chat");
  });
  expect(result.current.pane).toBe("chat");
  // history.state still holds the workspace entry the first back() is leaving.
  expect(window.history.state).toMatchObject({ rfPane: "workspace" });
  expect(back).toHaveBeenCalledTimes(1);
  // That back() lands on the entry before: its popstate is swallowed, and nothing is pushed
  // back, since the chat shows.
  window.history.replaceState(null, "");
  popstate(null);
  expect(result.current.pane).toBe("chat");
  expect(push).toHaveBeenCalledTimes(1);
  expect(back).toHaveBeenCalledTimes(1);
  // The user's next real Back is theirs, not swallowed.
  popstate({ rfPane: "workspace" });
  expect(result.current.pane).toBe("workspace");
});

test("a quick re-entry whose back() lands on a workspace entry pushes nothing more", () => {
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  act(() => result.current.setPane("chat"));
  act(() => result.current.setPane("workspace"));
  popstate({ rfPane: "workspace" });
  expect(result.current.pane).toBe("workspace");
  expect(push).toHaveBeenCalledTimes(1);
});

test("a quick re-entry whose back() never arrives gets its entry once the page stops waiting", () => {
  vi.useFakeTimers();
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  act(() => result.current.setPane("chat"));
  window.history.replaceState(null, "");
  act(() => result.current.setPane("workspace"));
  expect(push).toHaveBeenCalledTimes(1);
  act(() => void vi.advanceTimersByTime(PENDING_BACK_MS + 1));
  expect(push).toHaveBeenCalledTimes(2);
});

test("a back() that never arrives stops being waited for after PENDING_BACK_MS", () => {
  vi.useFakeTimers();
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  act(() => result.current.setPane("chat"));
  act(() => result.current.setPane("workspace"));
  act(() => void vi.advanceTimersByTime(PENDING_BACK_MS + 1));
  popstate(null);
  expect(result.current.pane).toBe("chat");
});

test("a popstate onto the workspace entry (Forward) shows the workspace; popstate never writes history", () => {
  const { result } = mount();
  popstate({ rfPane: "workspace" });
  expect(result.current.pane).toBe("workspace");
  expect(push).not.toHaveBeenCalled();
});

test("when not enabled (1100px and wider) setPane changes the pane without touching history", () => {
  const { result } = mount({ enabled: false });
  act(() => result.current.setPane("workspace"));
  expect(result.current.pane).toBe("workspace");
  expect(push).not.toHaveBeenCalled();
  act(() => result.current.setPane("chat"));
  expect(back).not.toHaveBeenCalled();
});

test("the pane survives being disabled and enabled again (crossing 1100px), with no second entry", () => {
  const { result, rerender } = mount();
  act(() => result.current.setPane("workspace"));
  rerender({ enabled: false });
  expect(result.current.pane).toBe("workspace");
  rerender({ enabled: true });
  expect(result.current.pane).toBe("workspace");
  expect(push).toHaveBeenCalledTimes(1);
});

test("entered while not enabled (from 1100px, or with the pane hidden), the entry is pushed once enabled", () => {
  const { result, rerender } = mount({ enabled: false });
  act(() => result.current.setPane("workspace"));
  expect(push).not.toHaveBeenCalled();
  rerender({ enabled: true });
  expect(push).toHaveBeenCalledTimes(1);
  expect(window.history.state).toMatchObject({ rfPane: "workspace" });
  popstate(null);
  expect(result.current.pane).toBe("chat");
});

test("enabling while on the chat pushes nothing", () => {
  const { rerender } = mount({ enabled: false });
  rerender({ enabled: true });
  expect(push).not.toHaveBeenCalled();
});

test("unmounting leaves history alone", () => {
  const { result, unmount } = mount();
  act(() => result.current.setPane("workspace"));
  unmount();
  expect(back).not.toHaveBeenCalled();
});

// Task 10 fix round 1 (B1): the track and its panes as the components draw them (their data-agent hooks are
// these same constants), laid out side by side: the track at 0, the chat at 0, the workspace at 390 minus the
// track's scrollLeft.
function track() {
  const el = document.createElement("div");
  el.dataset.agent = "panes";
  const chat = document.createElement("section");
  chat.dataset.agent = PANE_HOOK.chat;
  const ws = document.createElement("aside");
  ws.dataset.agent = PANE_HOOK.workspace;
  el.append(chat, ws);
  document.body.append(el);
  const rect = (left: number) => ({ left, right: left + 390, top: 0, bottom: 800, width: 390, height: 800, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  el.getBoundingClientRect = () => rect(0);
  chat.getBoundingClientRect = () => rect(-el.scrollLeft);
  ws.getBoundingClientRect = () => rect(390 - el.scrollLeft);
  return el;
}

test("a pane scroll that gets cancelled (a swipe's snap still settling) is put right once the settle window ends", () => {
  vi.useFakeTimers();
  const el = track();
  const calls: ScrollToOptions[] = [];
  // The smooth scroll is cancelled: it never moves the track. An instant one does.
  el.scrollTo = ((o: ScrollToOptions) => {
    calls.push(o);
    if (o.behavior === "instant") el.scrollLeft = o.left ?? 0;
  }) as typeof el.scrollTo;
  const scrollerRef = { current: el };
  const { result } = renderHook(() => usePanes({ enabled: true, scrollerRef }));
  calls.length = 0;
  act(() => result.current.setPane("workspace"));
  expect(calls, "the switch scrolls to the workspace").toEqual([{ left: 390 }]);
  act(() => void vi.advanceTimersByTime(1_000));
  expect(calls.at(-1), "and puts it there when that scroll did not arrive").toEqual({ left: 390, behavior: "instant" });
  expect(el.scrollLeft).toBe(390);
  el.remove();
});

test("a pane scroll that arrived is left alone", () => {
  vi.useFakeTimers();
  const el = track();
  const calls: ScrollToOptions[] = [];
  el.scrollTo = ((o: ScrollToOptions) => {
    calls.push(o);
    el.scrollLeft = o.left ?? 0;
  }) as typeof el.scrollTo;
  const scrollerRef = { current: el };
  const { result } = renderHook(() => usePanes({ enabled: true, scrollerRef }));
  calls.length = 0;
  act(() => result.current.setPane("workspace"));
  act(() => void vi.advanceTimersByTime(1_000));
  expect(calls).toEqual([{ left: 390 }]);
  el.remove();
});
