import type { FocusEvent } from "react";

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
 * Only focus that a key press caused is adjusted (Astra's re-review of round 5). Focus that a pointer press causes must
 * not move the table: the press is on a control that is at least partly in view, and scrolling between the press and
 * its release moves the control out from under the pointer, so the click is lost. A control wider than the region is
 * lined up by its leading edge (both edges cannot fit), and the second pass acts only if the control still has focus.
 */
let keyFocus = false;
let keyTimer = 0;
if (typeof document !== "undefined") {
  // The focus move a Tab press causes happens inside that key press, before any timer: the mark lasts for it only.
  document.addEventListener("keydown", () => {
    keyFocus = true;
    window.clearTimeout(keyTimer);
    keyTimer = window.setTimeout(() => { keyFocus = false; }, 0);
  }, true);
}

export function keepFocusInView(event: FocusEvent<HTMLElement>) {
  if (!keyFocus) return;
  const target = event.target;
  const region = target.closest<HTMLElement>('[role="group"][tabindex="0"]');
  if (!region || region === target) return;
  const adjust = () => {
    if (document.activeElement !== target || !region.isConnected) return;
    const box = region.getBoundingClientRect();
    const left = box.left + region.clientLeft;
    const right = left + region.clientWidth;
    const at = target.getBoundingClientRect();
    if (at.width === 0) return;
    if (at.left < left || at.width + 8 > region.clientWidth) region.scrollLeft += at.left - left - 4;
    else if (at.right > right) region.scrollLeft += at.right - right + 4;
  };
  adjust();
  requestAnimationFrame(adjust);
}
