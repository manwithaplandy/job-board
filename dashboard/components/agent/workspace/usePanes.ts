"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

// Which pane shows below 1100px (spec 10 S10.2): the chat or the workspace, two panes side by side
// in one horizontal scroll-snap track (`[data-agent="panes"]`). Nothing is moved in the DOM; the pane
// is a scroll position, kept in step with this state both ways.
//
// - setPane scrolls the track (smoothly, unless the user prefers reduced motion: the track's CSS
//   scroll-behavior decides). A swipe that settles on the other pane is seen by an
//   IntersectionObserver on the two panes and updates the state.
// - Whenever the workspace pane is on screen below 1100px, its history entry `{ rfPane:
//   "workspace" }` is on top (URL unchanged), so the phone's Back returns to the chat and never
//   leaves the page. Entering pushes it; so does enabling while on the workspace pane (a Show
//   that brings back a hidden workspace, narrowing past 1100px, or the fixture's initial pane).
//   A quick re-entry while the page's own back() is still in flight cannot push at once: Chrome
//   lets that back() land on the entry before the workspace's and the push is lost. So the entry
//   is put back when that back() lands (its swallowed popstate) or is given up on. Returning to the chat by the switch or a
//   swipe goes back when that entry is on top, so no dead entry is left, but never while the
//   page's own back() is still in flight: that one already takes the entry off, and a second
//   would leave the page (Chat, Workspace, Chat in quick succession). popstate never writes
//   history. The first popstate after the page's own back() is that back arriving and is
//   swallowed: back() is asynchronous, so a pane entered again before it lands is not left by it.
//   If no popstate comes within PENDING_BACK_MS (back() can be a no-op), the page stops waiting,
//   so the user's next real Back is not swallowed. (Moved from useExpandedView, spec 08 S6.3.)
// - `enabled` is false from 1100px, where both panes show: setPane then changes the state only,
//   with no history and no scroll. The state is kept, so crossing 1100px and back shows the same
//   pane again; enabling scrolls the track to it at once (and pushes the entry, as above).
// - Unmounting leaves history alone.

export type Pane = "chat" | "workspace";

export const PANE_CHAT = "Chat";
export const PANE_WORKSPACE = "Workspace";

/** How long the page's own back() may take to arrive as a popstate before the page stops waiting for it. */
export const PENDING_BACK_MS = 500;

/**
 * A programmatic scroll counts as ended once no scroll event has come for this long (where the browser has no
 * `scrollend`, and for a scroll that was cancelled before it moved at all).
 */
export const SCROLL_IDLE_MS = 150;

/** Keys that scroll the track sideways: pressed on the track itself, they are the user's gesture, as a drag is. */
const SIDEWAYS_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

/** How far a finger or a pointer moves before its direction counts (a tap moves less). */
const DRAG_SLOP_PX = 10;

/** A pane counts as settled on screen once this much of it is in the track's box. */
const SETTLED_RATIO = 0.9;

/**
 * The two panes' `data-agent` hooks. The chat section (AgentChat) and the workspace aside
 * (WorkspacePane) render these same constants, so a restyle that renames classes cannot strand the
 * hook (it did once: Task 10 renamed the classes this selected, and the switch did nothing).
 */
export const PANE_HOOK: Record<Pane, string> = { chat: "chat", workspace: "workspace" };

/** The two panes, children of the track. */
const PANE_SELECTOR: Record<Pane, string> = {
  chat: `:scope > [data-agent="${PANE_HOOK.chat}"]`,
  workspace: `:scope > [data-agent="${PANE_HOOK.workspace}"]`,
};

/** How much of `el` (0 to 1) is inside the track's box now; null when the track has no box (not laid out). */
function shownShare(track: HTMLElement, el: Element): number | null {
  const t = track.getBoundingClientRect();
  if (t.width === 0) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0) return 0;
  return Math.max(0, Math.min(r.right, t.right) - Math.max(r.left, t.left)) / r.width;
}

/** The pane most in view now, from the track's geometry; null when that cannot be measured. */
function paneInView(track: HTMLElement): Pane | null {
  const chat = track.querySelector(PANE_SELECTOR.chat);
  const workspace = track.querySelector(PANE_SELECTOR.workspace);
  if (!chat || !workspace) return null;
  const c = shownShare(track, chat);
  const w = shownShare(track, workspace);
  if (c === null || w === null || (c === 0 && w === 0)) return null;
  return w > c ? "workspace" : "chat";
}

/** Whether a history entry is the workspace pane's. History state is untrusted input. */
function isWorkspaceEntry(state: unknown): boolean {
  return state !== null && typeof state === "object" && "rfPane" in state && state.rfPane === "workspace";
}

export function usePanes({
  enabled,
  scrollerRef,
  initial = "chat",
}: {
  /** Below 1100px with a workspace shown. */
  enabled: boolean;
  /** The track, `[data-agent="panes"]`. */
  scrollerRef: RefObject<HTMLElement | null>;
  /** Fixture seam: start on this pane. Starting on the workspace below 1100px pushes its entry, as entering does. */
  initial?: Pane;
}): { pane: Pane; setPane(p: Pane): void } {
  const [pane, setPaneState] = useState<Pane>(initial);
  const latest = useRef({ pane, enabled });
  useLayoutEffect(() => {
    latest.current = { pane, enabled };
  });

  // The pane command in flight: the pane a programmatic scroll is heading for (null once the user took the track
  // over). Until its scroll has ended (`scrollend`, or SCROLL_IDLE_MS with no scroll event), the observer's reports
  // are the scroll passing through, not a swipe, even one at the settled threshold. Then, if it is still the current
  // command, it is put right when the scroll did not arrive. A sideways interaction of the user's with the track
  // cancels it (fix round 2, A2; round 3, A3): the command becomes a reconciliation, which, when that scrolling has
  // ended or gone idle (or at once if none follows), reads the pane from the track's final geometry and takes it the
  // way a swipe does, history included.
  const heading = useRef<{ pane: Pane | null; settle(): void } | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHeading = useCallback(() => {
    heading.current = null;
    if (idleTimer.current !== null) clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }, []);
  /** The command's scroll is still moving: wait for it to go idle again. */
  const waitForIdle = useCallback(() => {
    if (idleTimer.current !== null) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => heading.current?.settle(), SCROLL_IDLE_MS);
  }, []);

  const scrollTo = useCallback(
    (p: Pane, behavior?: ScrollBehavior) => {
      const track = scrollerRef.current;
      const target = track?.querySelector<HTMLElement>(PANE_SELECTOR[p]);
      if (!track || !target) return;
      clearHeading();
      const offset = () => target.getBoundingClientRect().left - track.getBoundingClientRect().left;
      const command = {
        pane: p,
        settle: () => {
          if (heading.current !== command) return;
          clearHeading();
          // A smooth scroll can be cancelled (a swipe's snap still settling when the switch is pressed): the state
          // then names a pane that is not on screen. Put it there, at once.
          if (latest.current.enabled && latest.current.pane === p && target.isConnected && Math.abs(offset()) > 1) {
            const left = track.scrollLeft + offset();
            if (typeof track.scrollTo === "function") track.scrollTo({ left, behavior: "instant" });
            else track.scrollLeft = left;
          }
        },
      };
      heading.current = command;
      waitForIdle();
      const left = track.scrollLeft + offset();
      // No behavior: the track's CSS scroll-behavior applies (smooth, or auto with reduced motion).
      if (typeof track.scrollTo === "function") track.scrollTo(behavior ? { left, behavior } : { left });
      else track.scrollLeft = left;
    },
    [scrollerRef, clearHeading, waitForIdle],
  );

  // Set while the page's own back() has not yet arrived as a popstate, for PENDING_BACK_MS at most.
  const pendingBack = useRef(false);
  const pendingBackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPendingBack = useCallback(() => {
    pendingBack.current = false;
    if (pendingBackTimer.current !== null) clearTimeout(pendingBackTimer.current);
    pendingBackTimer.current = null;
  }, []);

  /**
   * Puts the workspace entry on top unless it already is. Deferred while the page's own back() is
   * in flight (a push then is lost when that back() lands); settleBack() calls it again.
   */
  const pushWorkspaceEntry = useCallback(() => {
    if (pendingBack.current) return;
    if (!isWorkspaceEntry(window.history.state)) window.history.pushState({ rfPane: "workspace" }, "");
  }, []);

  /** The page's own back() landed or was given up on: if the workspace was entered meanwhile, restore its entry. */
  const settleBack = useCallback(() => {
    clearPendingBack();
    if (latest.current.pane === "workspace" && latest.current.enabled) pushWorkspaceEntry();
  }, [clearPendingBack, pushWorkspaceEntry]);

  /** The one way the pane changes by the user (switch, swipe, receipt, status line). */
  const go = useCallback(
    (next: Pane, scroll: boolean) => {
      if (latest.current.pane === next) return;
      latest.current = { ...latest.current, pane: next };
      setPaneState(next);
      if (next === "workspace") {
        if (latest.current.enabled) pushWorkspaceEntry();
      } else if (!pendingBack.current && isWorkspaceEntry(window.history.state)) {
        // At most one back() of the page's own in flight: while one is, history.state still shows
        // the workspace entry it is leaving, and a second back() would leave the page.
        clearPendingBack();
        pendingBack.current = true;
        pendingBackTimer.current = setTimeout(settleBack, PENDING_BACK_MS);
        window.history.back();
      }
      if (scroll && latest.current.enabled) scrollTo(next);
    },
    [clearPendingBack, settleBack, scrollTo, pushWorkspaceEntry],
  );

  // Drops the finger or pointer the track is holding for, if any (set by the track's effect below).
  const dropContact = useRef<() => void>(() => {});

  // An explicit press (the switch, a receipt, the status line) outranks a hold whose release may never arrive (a
  // finger that slid off the screen edge sends no touchend, and the page keeps focus): the hold is dropped. And when
  // a cancelled command is still waiting to be reconciled, a press on the pane the state already names goes there
  // all the same: the other pane may be the one on screen.
  const setPane = useCallback(
    (next: Pane) => {
      dropContact.current();
      if (latest.current.pane === next) {
        if (heading.current?.pane === null && latest.current.enabled) scrollTo(next);
        return;
      }
      go(next, true);
    },
    [go, scrollTo],
  );

  // The track's events while a command is in flight: its scroll moving (wait on), ending (settle it), or a sideways
  // interaction of the user's (cancel it: the track's final geometry decides, through the swipe's own path). Only
  // sideways input cancels: a tap, a vertical wheel or drag inside a pane, and typing (Space in a field) do not.
  // While a finger or a pointer is still down, the reconciliation waits (fix round 4, A1): a paused drag is not where
  // the track comes to rest. Its release starts the wait for scrollend or the idle fallback; a wheel or a key has no
  // "down" phase and keeps that timing from the cancel.
  // The contact is followed by identity (fix round 5, A1): a finger by its Touch.identifier, ended only when that
  // touch is in a touchend's or touchcancel's changedTouches (not by another finger lifting, and not by the
  // pointercancel the browser sends when it takes a pan over with the finger still down: touch pointers are ignored);
  // a mouse or a pen by its pointerId. A contact that can no longer report its release (the window lost focus, the
  // document was hidden) is dropped. No fixed timeout while a contact is genuinely down.
  useEffect(() => {
    const track = scrollerRef.current;
    if (!enabled || !track) return;
    const onScroll = () => {
      if (heading.current) waitForIdle();
    };
    const onScrollEnd = () => heading.current?.settle();
    /** The finger or the pointer down on the track, by identity. */
    let contact: { kind: "touch" | "pointer"; id: number } | null = null;
    const cancel = () => {
      const command = heading.current;
      if (command === null || command.pane === null) return;
      const reconcile = {
        pane: null,
        settle: () => {
          if (heading.current !== reconcile || contact !== null) return;
          clearHeading();
          if (!latest.current.enabled) return;
          const shown = paneInView(track);
          if (shown !== null) go(shown, false);
        },
      };
      heading.current = reconcile;
      waitForIdle();
    };
    // A drag: where it started, until its direction is known.
    let start: { x: number; y: number } | null = null;
    const begin = (kind: "touch" | "pointer", id: number, x: number, y: number) => {
      // A contact already down keeps the hold: another device starting on the track (a pen while the mouse is held)
      // does not take it over. The same contact starting again means its release was missed, and replaces it: a
      // lone finger (touchstart with one touch on the screen: the earlier finger is gone), or the same pointer.
      if (contact !== null && (contact.kind !== kind || (kind === "pointer" && contact.id !== id))) return;
      contact = { kind, id };
      start = { x, y };
    };
    const move = (x: number, y: number) => {
      if (start === null) return;
      const dx = Math.abs(x - start.x);
      const dy = Math.abs(y - start.y);
      if (dx < DRAG_SLOP_PX && dy < DRAG_SLOP_PX) return;
      start = null;
      if (dx > dy) cancel();
    };
    /** The contact is gone: a reconciliation in flight waits for the scroll's end or the idle fallback. */
    const release = () => {
      start = null;
      if (contact === null) return;
      contact = null;
      if (heading.current?.pane === null) waitForIdle();
    };
    const isOurs = (kind: "touch" | "pointer", id: number) => contact !== null && contact.kind === kind && contact.id === id;
    const ourTouch = (list: TouchList) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (t && isOurs("touch", t.identifier)) return t;
      }
      return null;
    };
    const onTouchStart = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      // One finger starts a drag; a second finger on the screen leaves the first one's contact as it is.
      if (e.touches.length === 1 && t) begin("touch", t.identifier, t.clientX, t.clientY);
      else start = null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = ourTouch(e.touches);
      if (t) move(t.clientX, t.clientY);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (ourTouch(e.changedTouches)) release();
    };
    // A mouse or a pen (a finger is followed by its touch events).
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "touch") begin("pointer", e.pointerId, e.clientX, e.clientY);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "touch" && e.buttons !== 0 && isOurs("pointer", e.pointerId)) move(e.clientX, e.clientY);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== "touch" && isOurs("pointer", e.pointerId)) release();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") release();
    };
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) cancel();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.target === track && SIDEWAYS_KEYS.has(e.key)) cancel();
    };
    dropContact.current = () => {
      contact = null;
      start = null;
    };
    track.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("scrollend", onScrollEnd);
    track.addEventListener("touchstart", onTouchStart, { passive: true });
    track.addEventListener("touchmove", onTouchMove, { passive: true });
    track.addEventListener("touchend", onTouchEnd, { passive: true });
    track.addEventListener("touchcancel", onTouchEnd, { passive: true });
    track.addEventListener("pointerdown", onPointerDown, { passive: true });
    track.addEventListener("pointermove", onPointerMove, { passive: true });
    // On the window: a mouse released outside the track still ends its drag.
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", onHidden);
    track.addEventListener("wheel", onWheel, { passive: true });
    track.addEventListener("keydown", onKey);
    return () => {
      track.removeEventListener("scroll", onScroll);
      track.removeEventListener("scrollend", onScrollEnd);
      track.removeEventListener("touchstart", onTouchStart);
      track.removeEventListener("touchmove", onTouchMove);
      track.removeEventListener("touchend", onTouchEnd);
      track.removeEventListener("touchcancel", onTouchEnd);
      track.removeEventListener("pointerdown", onPointerDown);
      track.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", onHidden);
      track.removeEventListener("wheel", onWheel);
      track.removeEventListener("keydown", onKey);
      // The track is gone or the panes are off: nothing is held for and no command is in flight (enabling again
      // scrolls to the current pane at once).
      dropContact.current = () => {};
      clearHeading();
    };
  }, [enabled, scrollerRef, waitForIdle, clearHeading, go]);

  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      if (pendingBack.current) {
        settleBack();
        return;
      }
      const next: Pane = isWorkspaceEntry(e.state) ? "workspace" : "chat";
      if (latest.current.pane === next) return;
      latest.current = { ...latest.current, pane: next };
      setPaneState(next);
      if (latest.current.enabled) scrollTo(next);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [settleBack, scrollTo]);

  // Enabling (the track appears, or the window narrows past 1100px): show the current pane at once,
  // and if that is the workspace, make sure its entry is on top so Back returns to the chat.
  useLayoutEffect(() => {
    if (!enabled) return;
    if (latest.current.pane === "workspace") pushWorkspaceEntry();
    scrollTo(latest.current.pane, "instant");
  }, [enabled, scrollTo, pushWorkspaceEntry]);

  // A swipe that settles on the other pane updates the state, as the switch would.
  useEffect(() => {
    const track = scrollerRef.current;
    if (!enabled || !track || typeof IntersectionObserver !== "function") return;
    const paneOf = new Map<Element, Pane>();
    for (const p of ["chat", "workspace"] as const) {
      const el = track.querySelector(PANE_SELECTOR[p]);
      if (el) paneOf.set(el, p);
    }
    // An entry is a snapshot from the frame it was taken in, and is delivered later. A command's scroll can start and
    // end in between (an instant scroll, then its `scrollend`, settles the command): a report of the pane it left
    // would then read as a swipe back. So the pane is measured again now. A track with no box (not laid out) has
    // nothing to measure, and the entry is taken as it is.
    const settledNow = (el: Element) => {
      const share = shownShare(track, el);
      return share === null || share >= SETTLED_RATIO;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const p = paneOf.get(entry.target);
          if (!p || !latest.current.enabled || !entry.isIntersecting || entry.intersectionRatio < SETTLED_RATIO) continue;
          if (!settledNow(entry.target)) continue;
          // A command in flight: the scroll passing through, even at the threshold. Its end settles it (fix round 3, A3).
          if (heading.current !== null) continue;
          go(p, false);
        }
      },
      { root: track, threshold: [SETTLED_RATIO] },
    );
    for (const el of paneOf.keys()) observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, scrollerRef, go]);

  // Unmount drops pending timers (and their flags with them).
  useEffect(
    () => () => {
      clearPendingBack();
      clearHeading();
    },
    [clearPendingBack, clearHeading],
  );

  return { pane, setPane };
}
