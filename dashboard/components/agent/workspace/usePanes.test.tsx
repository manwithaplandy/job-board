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

test("starts on the chat, or on the initial pane", () => {
  expect(mount().result.current.pane).toBe("chat");
  expect(mount({ enabled: true, initial: "workspace" }).result.current.pane).toBe("workspace");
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

test("the popstate that answers the page's own back() is swallowed, so a quick re-entry stays", () => {
  const { result } = mount();
  act(() => result.current.setPane("workspace"));
  act(() => result.current.setPane("chat"));
  // Entered again before the back() landed: the late popstate must not leave the workspace.
  window.history.replaceState(null, "");
  act(() => result.current.setPane("workspace"));
  expect(push).toHaveBeenCalledTimes(2);
  popstate(null);
  expect(result.current.pane).toBe("workspace");
  // The user's next real Back is not swallowed.
  popstate(null);
  expect(result.current.pane).toBe("chat");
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

test("the pane survives being disabled and enabled again (crossing 1100px)", () => {
  const { result, rerender } = mount();
  act(() => result.current.setPane("workspace"));
  rerender({ enabled: false });
  expect(result.current.pane).toBe("workspace");
  rerender({ enabled: true });
  expect(result.current.pane).toBe("workspace");
});

test("unmounting leaves history alone", () => {
  const { result, unmount } = mount();
  act(() => result.current.setPane("workspace"));
  unmount();
  expect(back).not.toHaveBeenCalled();
});
