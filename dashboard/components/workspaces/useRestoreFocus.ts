"use client";

import { useCallback, useEffect, useRef } from "react";

/** How long after an action focus is kept on the page. */
const RESTORE_WINDOW_MS = 4000;

/**
 * Keeps keyboard focus on the page after an action moves or replaces what had it. A row's
 * action (Shortlist, Move, Start preparing, an agent change's Undo) is followed by a refresh
 * that puts the row in another section or swaps its controls, so the focused button unmounts
 * and focus would fall to `<body>`. Call `remember(rowId)` as the action starts; when
 * `version` (the rows the page now shows) changes and focus is on `<body>`, it goes to that
 * row (an article with a tab index of -1), or else to the first element matching each of the
 * fallback selectors in turn (a collapsed section's heading; the first row of a section a
 * refresh filled; the button that opened a confirmation); `rowId` null goes straight to them.
 * Focus that is already somewhere on the page is left alone.
 */
export function useRestoreFocus(version: unknown) {
  const wanted = useRef<{ rowId: string | null; fallbacks: string[]; until: number } | null>(null);
  const remember = useCallback((rowId: string | null, ...fallbacks: Array<string | undefined>) => {
    wanted.current = { rowId, fallbacks: fallbacks.filter((f): f is string => f !== undefined), until: Date.now() + RESTORE_WINDOW_MS };
  }, []);
  useEffect(() => {
    const target = wanted.current;
    if (target === null) return;
    if (Date.now() > target.until) {
      wanted.current = null;
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body) {
      wanted.current = null;
      return;
    }
    let place = target.rowId === null ? null : document.querySelector<HTMLElement>(`[data-workspace-row="${target.rowId.replace(/["\\]/g, "\\$&")}"]`);
    for (const selector of target.fallbacks) place ??= document.querySelector<HTMLElement>(selector);
    // Kept after a success: an action's changes can arrive in two renders (the confirmation closes, then
    // the row is gone), so focus may need putting back once more. It lapses after RESTORE_WINDOW_MS.
    place?.focus();
  }, [version]);
  return remember;
}
