// @vitest-environment jsdom
// usePanes (spec 10 S10.2; plan Task 1.6): which pane shows below 1100px, the one history entry
// that the phone's Back closes, and the bookkeeping that keeps a programmatic back() from being
// read as the user's Back (Review Focus 3).
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PANE_HOOK, PENDING_BACK_MS, SCROLL_IDLE_MS, usePanes, type Pane } from "./usePanes";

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

// Task 10 fix round 2 (A2): a pane command is corrected when its scroll has ended, and only while it is still the
// current command: a new gesture of the user's on the track cancels it, and the observer decides.
describe("fix round 2, A2: the correction waits for the scroll's end", () => {
  let report: ((entries: Partial<IntersectionObserverEntry>[]) => void) | null = null;
  beforeEach(() => {
    report = null;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
          report = (entries) => cb(entries as IntersectionObserverEntry[]);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The track with a smooth scroll that never arrives (cancelled) and an instant one that does. */
  function mountCancelling() {
    vi.useFakeTimers();
    const el = track();
    const calls: ScrollToOptions[] = [];
    el.scrollTo = ((o: ScrollToOptions) => {
      calls.push(o);
      if (o.behavior === "instant") el.scrollLeft = o.left ?? 0;
    }) as typeof el.scrollTo;
    const scrollerRef = { current: el };
    const hook = renderHook(() => usePanes({ enabled: true, scrollerRef }));
    // Mounting scrolled the track to the chat at once; let that settle.
    act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
    calls.length = 0;
    const settledOn = (pane: "chat" | "workspace") =>
      act(() => report?.([{ target: el.querySelector(`:scope > [data-agent="${PANE_HOOK[pane]}"]`)!, isIntersecting: true, intersectionRatio: 1 }]));
    return { el, calls, hook, settledOn };
  }

  // Fix round 3 (A3): a report at the settled threshold (90%) is the scroll passing through, not its end: the command
  // is not released there, and a scroll that stopped at 90% is still put right when it has gone idle.
  test("a report at exactly the threshold does not release the command before the final alignment", () => {
    const { el, calls, hook } = mountCancelling();
    act(() => hook.result.current.setPane("workspace"));
    // The smooth scroll stopped with 90% of the workspace in view, and the observer reports exactly that.
    el.scrollLeft = 351;
    act(() => report?.([{ target: el.querySelector(`:scope > [data-agent="${PANE_HOOK.workspace}"]`)!, isIntersecting: true, intersectionRatio: 0.9 }]));
    expect(calls.filter((c) => c.behavior === "instant"), "not yet: the scroll may still be moving").toEqual([]);
    act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
    expect(calls.at(-1), "aligned once the scrolling has gone idle").toEqual({ left: 390, behavior: "instant" });
    expect(hook.result.current.pane).toBe("workspace");
    el.remove();
  });

  test("a cancelled smooth scroll and no new gesture: put right once scrolling has gone idle, not at a fixed time", () => {
    const { el, calls, hook } = mountCancelling();
    act(() => hook.result.current.setPane("workspace"));
    // A swipe's snap is still moving the track: the command waits while scroll events keep coming.
    act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS - 10));
    act(() => void el.dispatchEvent(new Event("scroll")));
    act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS - 10));
    expect(calls.filter((c) => c.behavior === "instant"), "not while the track still scrolls").toEqual([]);
    act(() => void vi.advanceTimersByTime(10));
    expect(calls.at(-1), "corrected once the scrolling went idle").toEqual({ left: 390, behavior: "instant" });
    expect(hook.result.current.pane).toBe("workspace");
    expect(el.scrollLeft).toBe(390);
    el.remove();
  });

  // Found by the full theme run (touch, 390): Workspace then Chat by arrow keys 15ms apart. The browser scrolled at
  // once, its scrollend settled the Chat command, and then the observer delivered the report it took while the
  // workspace was on screen. Read as a swipe, it put the switch back on the workspace.
  test("a report from before the last command's scroll ended does not move the switch back", () => {
    vi.useFakeTimers();
    const el = track();
    el.scrollTo = ((o: ScrollToOptions) => void (el.scrollLeft = o.left ?? 0)) as typeof el.scrollTo;
    const scrollerRef = { current: el };
    const hook = renderHook(() => usePanes({ enabled: true, scrollerRef }));
    act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
    const workspace = el.querySelector(`:scope > [data-agent="${PANE_HOOK.workspace}"]`)!;
    act(() => hook.result.current.setPane("workspace"));
    act(() => void el.dispatchEvent(new Event("scrollend")));
    act(() => hook.result.current.setPane("chat"));
    act(() => void el.dispatchEvent(new Event("scrollend")));
    expect(el.scrollLeft, "the track is on the chat").toBe(0);
    // The stale report: the workspace, settled, as it was before the Chat command.
    act(() => report?.([{ target: workspace, isIntersecting: true, intersectionRatio: 1 }]));
    expect(hook.result.current.pane, "the switch stays on the chat, where the track is").toBe("chat");
    el.remove();
  });

  test("scrollend settles the command at once", () => {
    const { el, calls, hook } = mountCancelling();
    act(() => hook.result.current.setPane("workspace"));
    act(() => void el.dispatchEvent(new Event("scroll")));
    act(() => void el.dispatchEvent(new Event("scrollend")));
    expect(calls.at(-1)).toEqual({ left: 390, behavior: "instant" });
    el.remove();
  });
});

// Task 10 fix round 3 (A3): only a sideways interaction with the track cancels a pane command; a cancelled command,
// once the track's scrolling has ended or gone idle (or at once if none follows), takes the pane the track shows, the
// way a swipe does, history included. jsdom has no IntersectionObserver here: no observer report is involved at all.
describe("fix round 3, A3: a cancelled command is reconciled from the track's final geometry", () => {
  /** The track, with a smooth scroll that never moves it (the user took it over) and an instant one that does. */
  function mountTrack() {
    vi.useFakeTimers();
    const el = track();
    const calls: ScrollToOptions[] = [];
    el.scrollTo = ((o: ScrollToOptions) => {
      calls.push(o);
      if (o.behavior === "instant") el.scrollLeft = o.left ?? 0;
    }) as typeof el.scrollTo;
    const field = document.createElement("textarea");
    el.querySelector(`:scope > [data-agent="${PANE_HOOK.chat}"]`)!.append(field);
    const scrollerRef = { current: el };
    const hook = renderHook(() => usePanes({ enabled: true, scrollerRef }));
    act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
    calls.length = 0;
    return { el, calls, hook, field };
  }
  /**
   * A touch event for one finger (`id`, its Touch.identifier). `others` are fingers that stay on the screen: they are
   * in `touches` too (fix round 5, A1: a contact is ended only by its own touch in `changedTouches`).
   */
  const touch = (
    target: EventTarget,
    type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
    x = 0,
    y = 0,
    { id = 0, others = [] as Array<{ identifier: number; clientX: number; clientY: number }> } = {},
  ) => {
    const e = new Event(type, { bubbles: true });
    const self = { identifier: id, clientX: x, clientY: y };
    const lifted = type === "touchend" || type === "touchcancel";
    Object.defineProperty(e, "touches", { value: lifted ? others : [...others, self] });
    Object.defineProperty(e, "changedTouches", { value: [self] });
    act(() => void target.dispatchEvent(e));
  };
  /** A finger put down, moved, and (unless `hold`) lifted again (fix round 4, A1: the round-3 helper never lifted it). */
  const drag = (target: EventTarget, dx: number, dy: number, { hold = false } = {}) => {
    touch(target, "touchstart", 200, 300);
    touch(target, "touchmove", 200 + dx, 300 + dy);
    if (!hold) touch(target, "touchend");
  };
  const pointer = (
    target: EventTarget,
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    x = 0,
    y = 0,
    { pointerType = "mouse", pointerId = 1 } = {},
  ) => {
    const e = new Event(type, { bubbles: true });
    Object.assign(e, { pointerType, pointerId, clientX: x, clientY: y, buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1 });
    act(() => void target.dispatchEvent(e));
  };

  const CANCELLING: Array<[string, (el: HTMLElement) => void]> = [
    ["a sideways touch drag", (el) => drag(el, -40, 3)],
    ["a sideways wheel", (el) => act(() => void el.dispatchEvent(new WheelEvent("wheel", { deltaX: -30, bubbles: true })))],
    ["shift and a wheel", (el) => act(() => void el.dispatchEvent(new WheelEvent("wheel", { deltaY: 30, shiftKey: true, bubbles: true })))],
    ["ArrowLeft on the track itself", (el) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })))],
  ];
  for (const [what, cancel] of CANCELLING) {
    test(`Workspace pressed, then ${what}: the track stays on the chat, so the state, the switch and history say Chat`, () => {
      const { el, calls, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      expect(window.history.state, "the workspace entry was pushed").toEqual({ rfPane: "workspace" });
      cancel(el);
      // No scroll event follows at all: the track never left the chat.
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane, "the switch says Chat").toBe("chat");
      expect(back, "the workspace entry is taken off, as a swipe back does").toHaveBeenCalledTimes(1);
      expect(calls.filter((c) => c.behavior === "instant"), "nothing pulls the track to the workspace").toEqual([]);
      act(() => void vi.advanceTimersByTime(2_000));
      expect(hook.result.current.pane).toBe("chat");
      el.remove();
    });
  }

  test("cancelled while the track still scrolls: reconciled at scrollend, from where the track came to rest", () => {
    const { el, hook } = mountTrack();
    act(() => hook.result.current.setPane("workspace"));
    drag(el, -40, 0);
    act(() => void el.dispatchEvent(new Event("scroll")));
    expect(hook.result.current.pane, "not before the scroll has ended").toBe("workspace");
    act(() => void el.dispatchEvent(new Event("scrollend")));
    expect(hook.result.current.pane).toBe("chat");
    expect(back).toHaveBeenCalledTimes(1);
    el.remove();
  });

  test("Chat pressed, but the drag carried the track on to the workspace: the state follows the track, which stays there", () => {
    // Fix round 4, A1: started from a Chat command, so a cancel that did nothing would pull the track back to the chat.
    const { el, calls, hook } = mountTrack();
    act(() => hook.result.current.setPane("workspace"));
    act(() => void el.dispatchEvent(new Event("scrollend")));
    el.scrollLeft = 390;
    calls.length = 0;
    act(() => hook.result.current.setPane("chat"));
    drag(el, -40, 0);
    act(() => void el.dispatchEvent(new Event("scrollend")));
    expect(hook.result.current.pane, "the switch says Workspace").toBe("workspace");
    expect(calls.filter((c) => c.behavior === "instant"), "nothing pulls the track back to the chat").toEqual([]);
    expect(el.scrollLeft).toBe(390);
    el.remove();
  });

  describe("fix round 5, A1: the hold ends only when the cancelling contact itself is released", () => {
    test("the browser takes the pan over (pointercancel for the touch) with the finger still down: nothing settles; touchend reconciles once", () => {
      const { el, calls, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      touch(el, "touchstart", 200, 300);
      touch(el, "touchmove", 160, 303);
      // The browser's own pan begins: it cancels the touch's pointer stream; the finger stays on the screen.
      pointer(el, "pointercancel", 160, 303, { pointerType: "touch", pointerId: 7 });
      el.scrollLeft = 150;
      act(() => void el.dispatchEvent(new Event("scroll")));
      act(() => void vi.advanceTimersByTime(200));
      expect(hook.result.current.pane, "no state change while the finger is down").toBe("workspace");
      expect(back, "no history call while the finger is down").not.toHaveBeenCalled();
      expect(calls.filter((c) => c.behavior === "instant")).toEqual([]);
      touch(el, "touchend", 160, 303);
      el.scrollLeft = 0;
      act(() => void el.dispatchEvent(new Event("scrollend")));
      expect(hook.result.current.pane).toBe("chat");
      expect(back).toHaveBeenCalledTimes(1);
      act(() => void vi.advanceTimersByTime(2_000));
      expect(back).toHaveBeenCalledTimes(1);
      el.remove();
    });

    test("two fingers: lifting the second leaves the hold in force; lifting the first ends it", () => {
      const { el, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      const first = { identifier: 1, clientX: 160, clientY: 303 };
      touch(el, "touchstart", 200, 300, { id: 1 });
      touch(el, "touchmove", 160, 303, { id: 1 });
      touch(el, "touchstart", 300, 400, { id: 2, others: [first] });
      touch(el, "touchend", 300, 400, { id: 2, others: [first] });
      act(() => void vi.advanceTimersByTime(200));
      expect(hook.result.current.pane, "the first finger is still down").toBe("workspace");
      expect(back).not.toHaveBeenCalled();
      touch(el, "touchend", 160, 303, { id: 1 });
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane).toBe("chat");
      expect(back).toHaveBeenCalledTimes(1);
      el.remove();
    });

    for (const [what, lose] of [
      ["the window loses focus", () => act(() => void window.dispatchEvent(new Event("blur")))],
      [
        "the document is hidden",
        () => {
          Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
          act(() => void document.dispatchEvent(new Event("visibilitychange")));
        },
      ],
    ] as const) {
      test(`a mouse held, then ${what}: the hold ends and the reconciliation follows`, () => {
        const { el, hook } = mountTrack();
        act(() => hook.result.current.setPane("workspace"));
        pointer(el, "pointerdown", 200, 300);
        pointer(el, "pointermove", 160, 302);
        act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 4));
        expect(hook.result.current.pane, "held").toBe("workspace");
        lose();
        act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
        expect(hook.result.current.pane).toBe("chat");
        expect(back).toHaveBeenCalledTimes(1);
        Reflect.deleteProperty(document, "visibilityState");
        el.remove();
      });
    }

    // Astra's re-review of fix round 5: a second device must not take the hold over, and a hold whose release
    // never arrives must not leave the switch dead.
    test("a pen pressed and released on the track while the mouse is held does not end the mouse's hold", () => {
      const { el, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      pointer(el, "pointerdown", 200, 300, { pointerId: 1 });
      pointer(el, "pointermove", 160, 302, { pointerId: 1 });
      pointer(el, "pointerdown", 100, 100, { pointerType: "pen", pointerId: 9 });
      pointer(el, "pointerup", 100, 100, { pointerType: "pen", pointerId: 9 });
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 4));
      expect(hook.result.current.pane, "the mouse is still down").toBe("workspace");
      expect(back).not.toHaveBeenCalled();
      pointer(document.body, "pointerup", 0, 0, { pointerId: 1 });
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane).toBe("chat");
      expect(back).toHaveBeenCalledTimes(1);
      el.remove();
    });

    test("the finger's release never arrives: pressing the same pane on the switch drops the hold and goes there", () => {
      const { el, calls, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      touch(el, "touchstart", 200, 300);
      touch(el, "touchmove", 160, 303);
      // No touchend (the finger slid off the screen edge); the page keeps focus. The chat is on screen.
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 10));
      expect(hook.result.current.pane, "still waiting on the lost release").toBe("workspace");
      calls.length = 0;
      act(() => hook.result.current.setPane("workspace"));
      expect(calls, "the press scrolls to the workspace though the state already names it").toEqual([{ left: 390 }]);
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(el.scrollLeft, "and it arrives").toBe(390);
      expect(hook.result.current.pane).toBe("workspace");
      expect(back).not.toHaveBeenCalled();
      el.remove();
    });

    test("the finger's release never arrives: pressing the other pane drops the hold, so a later cancel is reconciled", () => {
      const { el, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      touch(el, "touchstart", 200, 300);
      touch(el, "touchmove", 160, 303);
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 10));
      act(() => hook.result.current.setPane("chat"));
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane).toBe("chat");
      act(() => hook.result.current.setPane("workspace"));
      act(() => void el.dispatchEvent(new WheelEvent("wheel", { deltaX: -30, bubbles: true })));
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane, "the stale finger no longer blocks the reconciliation").toBe("chat");
      el.remove();
    });

    test("another mouse button's or pen's release does not end the held mouse's drag", () => {
      const { el, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      pointer(el, "pointerdown", 200, 300, { pointerId: 1 });
      pointer(el, "pointermove", 160, 302, { pointerId: 1 });
      pointer(document.body, "pointerup", 0, 0, { pointerType: "pen", pointerId: 9 });
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 4));
      expect(hook.result.current.pane).toBe("workspace");
      pointer(document.body, "pointerup", 0, 0, { pointerId: 1 });
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane).toBe("chat");
      el.remove();
    });
  });

  describe("fix round 4, A1: no reconciliation while the cancelling drag is still down", () => {
    const HOLDS: Array<[string, (el: HTMLElement) => void, (el: HTMLElement) => void]> = [
      ["a finger", (el) => drag(el, -40, 3, { hold: true }), (el) => touch(el, "touchend")],
      ["a finger, then touchcancel", (el) => drag(el, -40, 3, { hold: true }), (el) => touch(el, "touchcancel")],
      ["a mouse", (el) => { pointer(el, "pointerdown", 200, 300); pointer(el, "pointermove", 160, 302); }, (el) => pointer(el, "pointerup")],
      ["a mouse, then pointercancel", (el) => { pointer(el, "pointerdown", 200, 300); pointer(el, "pointermove", 160, 302); }, (el) => pointer(el, "pointercancel")],
    ];
    for (const [what, hold, release] of HOLDS) {
      test(`${what} held past ${SCROLL_IDLE_MS} ms with the chat more visible changes nothing; the release reconciles once`, () => {
        const { el, calls, hook } = mountTrack();
        act(() => hook.result.current.setPane("workspace"));
        hold(el);
        // Paused mid-drag, the chat more visible than the workspace.
        el.scrollLeft = 150;
        act(() => void el.dispatchEvent(new Event("scroll")));
        act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 4));
        act(() => void el.dispatchEvent(new Event("scrollend")));
        expect(hook.result.current.pane, "no state change while held").toBe("workspace");
        expect(back, "no history call while held").not.toHaveBeenCalled();
        expect(calls.filter((c) => c.behavior === "instant"), "no scroll while held").toEqual([]);
        // Released: the snap takes the track to the chat, and that geometry decides, once.
        release(el);
        el.scrollLeft = 0;
        act(() => void el.dispatchEvent(new Event("scrollend")));
        expect(hook.result.current.pane).toBe("chat");
        expect(back).toHaveBeenCalledTimes(1);
        act(() => void vi.advanceTimersByTime(2_000));
        expect(back).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledTimes(1);
        el.remove();
      });
    }

    test("a mouse released outside the track still ends the drag", () => {
      const { el, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      pointer(el, "pointerdown", 200, 300);
      pointer(el, "pointermove", 160, 302);
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 4));
      expect(hook.result.current.pane).toBe("workspace");
      pointer(document.body, "pointerup");
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane).toBe("chat");
      el.remove();
    });

    test("released with no scroll after it: reconciled at the idle fallback", () => {
      const { el, hook } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      drag(el, -40, 3, { hold: true });
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS * 4));
      expect(hook.result.current.pane).toBe("workspace");
      touch(el, "touchend");
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(hook.result.current.pane).toBe("chat");
      expect(back).toHaveBeenCalledTimes(1);
      el.remove();
    });
  });

  const NOT_CANCELLING: Array<[string, (el: HTMLElement, field: HTMLTextAreaElement) => void]> = [
    ["a vertical wheel", (el) => act(() => void el.dispatchEvent(new WheelEvent("wheel", { deltaY: 60, bubbles: true })))],
    ["a mostly vertical wheel with a small sideways delta", (el) => act(() => void el.dispatchEvent(new WheelEvent("wheel", { deltaX: 3, deltaY: 60, bubbles: true })))],
    ["a tap inside a pane", (el) => {
      touch(el.querySelector(`:scope > [data-agent="${PANE_HOOK.chat}"]`)!, "touchstart", 120, 300);
      touch(el.querySelector(`:scope > [data-agent="${PANE_HOOK.chat}"]`)!, "touchend");
    }],
    ["a vertical touch scroll inside a pane", (el) => drag(el.querySelector(`:scope > [data-agent="${PANE_HOOK.chat}"]`)!, 4, -60)],
    ["Space typed in a text field", (_el, field) => act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })))],
    ["ArrowLeft typed in a text field", (_el, field) => act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })))],
  ];
  for (const [what, input] of NOT_CANCELLING) {
    test(`${what} does not cancel the command: it completes on the workspace`, () => {
      const { el, calls, hook, field } = mountTrack();
      act(() => hook.result.current.setPane("workspace"));
      input(el, field);
      act(() => void vi.advanceTimersByTime(SCROLL_IDLE_MS));
      expect(calls.at(-1), "the command was put right: the track is on the workspace").toEqual({ left: 390, behavior: "instant" });
      expect(el.scrollLeft).toBe(390);
      expect(hook.result.current.pane).toBe("workspace");
      expect(back).not.toHaveBeenCalled();
      el.remove();
    });
  }
});
