import { useCallback, type RefObject } from "react";

/**
 * Brings a control that takes focus inside a table's scroll region fully into the region's visible box, sideways.
 *
 * Why it is needed (Task 9 fix round 5, R7): tabbing through the tenants table at 320, 330 and 360px leaves some stops
 * only partly inside the region (a Set button 26px past its right edge, a disclosure 54px past its left): the browser's
 * own scroll on focus does not move a control that is already partly visible, and the table is wider than the region.
 * Nothing in the app's CSS causes it (the cell's `overflow: hidden` was ruled out; the same control focused directly
 * from scroll position 0 is scrolled to). The handler runs after the browser's own scroll, moves the region by what is
 * still hidden (and only the region, not the page), and leaves the region itself (it is a tab stop too) alone.
 *
 * Focus that a pointer press causes is the one kind left alone (Astra's re-reviews of round 5): the press is on a
 * control that is at least partly in view, and scrolling between the press and its release moves the control out from
 * under the pointer, so the click is lost. Every other focus move is adjusted: Tab and arrow keys, a script's focus()
 * after a save, focus restored when a popup closes, a screen reader moving focus. The mark is set by the press on the
 * table's own box (no document listener) and lasts until the release, or the end of the press's task if the release
 * happens elsewhere; the focus a press causes arrives inside that task. A control wider than the region is lined up by
 * its leading edge (both edges cannot fit), and the second pass acts only if the control still has focus.
 */
let pressing = false;
let pressTimer = 0;
function pressStart() {
  pressing = true;
  window.clearTimeout(pressTimer);
  pressTimer = window.setTimeout(() => { pressing = false; }, 0);
}
function pressEnd() {
  pressing = false;
}

function keepFocusInView(target: HTMLElement) {
  if (document.activeElement !== target) return;
  const region = target.closest<HTMLElement>('[role="group"][tabindex="0"]');
  if (!region || region === target) return;
  const box = region.getBoundingClientRect();
  const left = box.left + region.clientLeft;
  const right = left + region.clientWidth;
  const at = target.getBoundingClientRect();
  if (at.width === 0) return;
  if (at.left < left || at.width + 8 > region.clientWidth) region.scrollLeft += at.left - left - 4;
  else if (at.right > right) region.scrollLeft += at.right - right + 4;
}

/** Native date inputs in mobile WebKit can take keyboard focus without
 * firing focusin (React's onFocus). Capture focus on the table itself. */
export function useTableFocusInView(tableBoxRef?: RefObject<HTMLDivElement | null>) {
  const ref = useCallback((box: HTMLDivElement | null) => {
    if (!box) return;
    if (tableBoxRef) tableBoxRef.current = box;
    const onFocus = ({ target }: FocusEvent) => {
      if (pressing || !(target instanceof HTMLElement)) return;
      keepFocusInView(target);
      requestAnimationFrame(() => keepFocusInView(target));
    };
    box.addEventListener("focus", onFocus, true);
    // Resizing keeps the same focused element. A keyboard-opened popup
    // will use its position as the anchor, so keep it inside the table.
    let width = box.clientWidth;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      const target = box.ownerDocument.activeElement;
      if (target instanceof HTMLElement && box.contains(target)) {
        requestAnimationFrame(() => keepFocusInView(target));
      }
    });
    observer?.observe(box);
    return () => {
      box.removeEventListener("focus", onFocus, true);
      observer?.disconnect();
      if (tableBoxRef) tableBoxRef.current = null;
    };
  }, [tableBoxRef]);

  return { ref, onMouseDownCapture: pressStart, onMouseUpCapture: pressEnd };
}
