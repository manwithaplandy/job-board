"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";

/**
 * A button's visible words, sized to the longest of the words it can show, so it does not move
 * or resize when it flips ("Save" ↔ "Saving…", "Copy text" ↔ "Copied!"). The other words sit in
 * the same grid cell, invisible and hidden from assistive technology; pass the shown words as the
 * Button's `label` too, so its accessible name is what it shows.
 */
export function StableLabel({ shown, all }: { shown: string; all: readonly string[] }) {
  return (
    <span className="stable-label">
      <span>{shown}</span>
      {all.filter((words) => words !== shown).map((words) => (
        <span key={words} className="stable-label__ghost" aria-hidden="true">{words}</span>
      ))}
    </span>
  );
}

/** A polite announcement kept outside the button that caused it (a copy's "Copied!"). */
export function Announce({ children }: { children: React.ReactNode }) {
  return (
    <VisuallyHidden>
      <span role="status" aria-live="polite">{children}</span>
    </VisuallyHidden>
  );
}

/** How long after one action-row press another is ignored: a double tap's second tap lands inside it. */
export const DOUBLE_PRESS_MS = 400;
let lastPressAt = Number.NEGATIVE_INFINITY;

/**
 * An action Button for a row of actions whose press replaces or moves the control under the
 * pointer (a shortlist row's Shortlist → the next row's; a confirmation's Regenerate → the
 * document buttons and the View documents link). The second tap of a double tap or the second
 * click of a double click would then act on whatever arrived there, so such a press is ignored:
 * one that the browser counts as part of a multi-click (`event.detail > 1`), or one that comes
 * within DOUBLE_PRESS_MS of the previous press on any of these buttons (taps the browser does not
 * count together). That window holds for every activation, keyboard ones (`event.detail === 0`)
 * included: a held Enter repeats, and the press replaces the control under focus, so exempting
 * keys would act again on key repeat. The cost: a deliberate second action within
 * DOUBLE_PRESS_MS of the last, by pointer or by key, needs a second press once the window has
 * passed. A press after the window acts as usual. With `href` it is a link under the same guard.
 */
export function ArmedButton({ onClick, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      {...props}
      onClick={(event) => {
        const now = performance.now();
        const sinceLast = now - lastPressAt;
        const tooSoon = sinceLast >= 0 && sinceLast < DOUBLE_PRESS_MS;
        if (event.detail > 1 || tooSoon) {
          // Also the press's own default: a submit button must not submit, a link must not navigate.
          event.preventDefault();
          return;
        }
        lastPressAt = now;
        onClick?.(event);
      }}
    />
  );
}

/**
 * A closed-by-default disclosure (the agent's activity, a memo version's text, a résumé's
 * text): an Astryx Collapsible whose whole 44px header row is the trigger, with
 * its chevron; closed, the content is not rendered at all, so nothing in it can take focus.
 */
export function DetailDisclosure({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible isOpen={open} onOpenChange={setOpen} chevronPosition="start" trigger={<Text weight="semibold">{title}</Text>}>
      {open && children}
    </Collapsible>
  );
}

/**
 * Focus for a control that replaces the one just pressed. `arm()` before the action (or, after an
 * awaited save, right before the state change that closes the form); give each control that can
 * replace it `ref={takeFocus}`: the first to mount in that commit takes focus, so it never falls
 * to <body> when the pressed control unmounts (a confirmation's Cancel → the Regenerate button
 * that opened it).
 */
export function useFocusReplacement() {
  const pending = useRef(false);
  // Armed for the one commit the press causes, and no longer. `arm()` also schedules a render of
  // this component, batched with the action's own state change, so that commit always comes;
  // the replacement mounts in it (its ref runs before this component's layout effect), and the
  // layout effect then disarms. So if no replacement mounts (a press that changed nothing), a
  // later, unrelated mount does not take focus.
  const [, setArmed] = useState(0);
  const arm = useCallback(() => {
    pending.current = true;
    setArmed((n) => n + 1);
  }, []);
  useLayoutEffect(() => {
    pending.current = false;
  });
  const takeFocus = useCallback((el: HTMLElement | null) => {
    if (el && pending.current) {
      pending.current = false;
      el.focus();
    }
  }, []);
  return { arm, takeFocus };
}

