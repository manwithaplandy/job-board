"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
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
 * An action Button for the detail pane's action row (Reject, Mark as applied, Un-reject, the
 * applied chip's Undo). A press there replaces the control under the pointer (Mark as applied →
 * the chip's Undo; Reject → the next role's Reject), so the second tap of a double tap or the
 * second click of a double click would reverse the action or repeat it on the next role. Such a
 * press is ignored: one that the browser counts as part of a multi-click (`event.detail > 1`), or
 * one that comes within DOUBLE_PRESS_MS of the previous press on any of these buttons (taps the
 * browser does not count together). That window holds for every activation, keyboard ones
 * (`event.detail === 0`) included: a held Enter repeats, and the press replaces the control under
 * focus (Mark as applied → Undo), so exempting keys would apply and undo on key repeat. The cost:
 * a deliberate second action within DOUBLE_PRESS_MS of the last, by pointer or by key, needs a
 * second press once the window has passed. A press after the window acts as usual.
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
 * A closed-by-default disclosure in the detail pane (the saved descriptions, the current
 * application questions): an Astryx Collapsible whose whole 44px header row is the trigger, with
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
 * to <body> when the pressed control unmounts (Cancel during a generation → Generate, Regenerate
 * or Retry).
 */
export function useFocusReplacement() {
  const pending = useRef(false);
  // Armed for the one commit the press causes, and no longer. `arm()` also schedules a render of
  // this component, batched with the action's own state change, so that commit always comes;
  // the replacement mounts in it (its ref runs before this component's layout effect), and the
  // layout effect then disarms. So if no replacement mounts (a plan gate left the panel as it
  // was, a Cancel that changed nothing), a later, unrelated mount does not take focus.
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

/**
 * When a generation row stops being busy (done or failed) while focus was in it, the row's
 * controls unmount and focus would fall to <body>: put it on the panel's first live control
 * instead (Download PDF when done, Retry when failed).
 */
export function useRefocusWhenSettled(container: RefObject<HTMLElement | null>, busy: boolean) {
  const wasBusy = useRef(busy);
  useLayoutEffect(() => {
    if (wasBusy.current && !busy) {
      const active = document.activeElement;
      if (!active || active === document.body) {
        container.current?.querySelector<HTMLElement>('button:not([aria-disabled="true"]), a[href]')?.focus();
      }
    }
    wasBusy.current = busy;
  }, [busy, container]);
}
