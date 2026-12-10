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

/** Keys that scroll the track: pressed on it, they are the user's gesture, as a drag or a wheel is. */
const SCROLL_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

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

  // The pane command in flight: the pane a programmatic scroll is heading for. Until its scroll has ended, the
  // observer's reports of the other pane are the scroll passing through, not a swipe. A new gesture of the user's on
  // the track (a touch, a pointer press, a wheel, a scroll key) cancels it, and from then on the observer decides
  // (fix round 2, A2). When its scroll ends (`scrollend`, or SCROLL_IDLE_MS with no scroll event) and it is still
  // the current command, it is put right if the scroll did not arrive.
  const heading = useRef<{ pane: Pane; settle(): void } | null>(null);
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

  // The track's events while a command is in flight: its scroll moving (wait on), ending (settle it), or a new
  // gesture of the user's (cancel it: the observer decides where the track comes to rest).
  useEffect(() => {
    const track = scrollerRef.current;
    if (!enabled || !track) return;
    const onScroll = () => {
      if (heading.current) waitForIdle();
    };
    const onScrollEnd = () => heading.current?.settle();
    const onGesture = () => {
      if (heading.current) clearHeading();
    };
    const onKey = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key)) onGesture();
    };
    track.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("scrollend", onScrollEnd);
    track.addEventListener("pointerdown", onGesture, { passive: true });
    track.addEventListener("touchstart", onGesture, { passive: true });
    track.addEventListener("wheel", onGesture, { passive: true });
    track.addEventListener("keydown", onKey);
    return () => {
      track.removeEventListener("scroll", onScroll);
      track.removeEventListener("scrollend", onScrollEnd);
      track.removeEventListener("pointerdown", onGesture);
      track.removeEventListener("touchstart", onGesture);
      track.removeEventListener("wheel", onGesture);
      track.removeEventListener("keydown", onKey);
    };
  }, [enabled, scrollerRef, waitForIdle, clearHeading]);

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

  const setPane = useCallback((next: Pane) => go(next, true), [go]);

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
    // end in between (an instant scroll, then its `scrollend`, clears the guard below): a report of the pane it left
    // would then read as a swipe back. So the pane is measured again now. A track with no box (not laid out) has
    // nothing to measure, and the entry is taken as it is.
    const settledNow = (el: Element) => {
      const t = track.getBoundingClientRect();
      if (t.width === 0) return true;
      const r = el.getBoundingClientRect();
      const seen = Math.min(r.right, t.right) - Math.max(r.left, t.left);
      return r.width > 0 && seen / r.width >= SETTLED_RATIO;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const p = paneOf.get(entry.target);
          if (!p || !latest.current.enabled || !entry.isIntersecting || entry.intersectionRatio < SETTLED_RATIO) continue;
          if (!settledNow(entry.target)) continue;
          if (heading.current !== null) {
            if (p === heading.current.pane) clearHeading();
            continue;
          }
          go(p, false);
        }
      },
      { root: track, threshold: [SETTLED_RATIO] },
    );
    for (const el of paneOf.keys()) observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, scrollerRef, go, clearHeading]);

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
