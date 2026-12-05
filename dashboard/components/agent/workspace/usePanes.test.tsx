// @vitest-environment jsdom
// usePanes (spec 10 S10.2; plan Task 1.6): which pane shows below 1100px, the one history entry
// that the phone's Back closes, and the bookkeeping that keeps a programmatic back() from being
// read as the user's Back (Review Focus 3).
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PENDING_BACK_MS, usePanes, type Pane } from "./usePanes";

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
