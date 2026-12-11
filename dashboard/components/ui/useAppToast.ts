"use client";

import { createElement, Fragment, useMemo } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";

export interface AppToastAction {
  label: string;
  onAction(): void;
}

/** Takes the toast down early (a superseded Undo, an action that failed). Safe to call twice. */
export type DismissToast = () => void;

export interface AppToastOptions {
  /**
   * How long the toast stays up, in ms. Given, any toast goes by itself after it, an error too. Not given: an info
   * with an action stays 10s, an info with none Astryx's 5s, and an error stays until it is dismissed. Hover and
   * focus pause the timer.
   */
  durationMs?: number;
  /** Runs once the toast is taken down, by its action, its close control, its timer or a dismiss. */
  onHide?: () => void;
}

/** One action, or several side by side in the order given (Undo, then View). */
export type AppToastActions = AppToastAction | readonly AppToastAction[];

export interface AppToast {
  /** A neutral message, optionally with actions (Undo, View). */
  info(body: string, action?: AppToastActions, options?: AppToastOptions): DismissToast;
  /** A failure, announced assertively. Astryx keeps an error up until it is dismissed, unless `durationMs` is given. */
  error(body: string, action?: AppToastActions, options?: AppToastOptions): DismissToast;
}

const isActionList = (a: AppToastActions): a is readonly AppToastAction[] => Array.isArray(a);

// A toast that carries an action stays up long enough to reach it (the old sonner action
// toasts ran 10 seconds); Astryx pauses the timer while the toast is hovered or focused.
const ACTION_TOAST_MS = 10_000;

/**
 * The app's one toast interface, on Astryx's toast (useToast). The viewport is the
 * LayerProvider in app/providers.tsx. The action is a ghost Button in the toast's end
 * slot: it runs once, then dismisses the toast.
 */
export function useAppToast(): AppToast {
  const showToast = useToast();
  return useMemo(() => {
    const show = (type: "info" | "error", body: string, action?: AppToastActions, options: AppToastOptions = {}): DismissToast => {
      const onHide = options.onHide ? () => options.onHide?.() : undefined;
      const list: readonly AppToastAction[] = action === undefined ? [] : isActionList(action) ? action : [action];
      // An explicit duration holds for every toast (a failed generation's error goes after ten seconds, as it did
      // before Astryx: fix round 1, B5). Astryx hides an error by itself only when told to.
      const timed = options.durationMs === undefined ? null : { isAutoHide: true, autoHideDuration: options.durationMs };
      if (list.length === 0) return showToast({ type, body, ...timed, onHide });
      let dismiss: () => void = () => {};
      // One press per toast: the first action taken runs, the toast goes, any later press is ignored.
      let done = false;
      const button = (a: AppToastAction) =>
        createElement(Button, {
          key: a.label,
          label: a.label,
          variant: "ghost",
          onClick: () => {
            if (done) return;
            done = true;
            a.onAction();
            dismiss();
          },
        });
      dismiss = showToast({
        type,
        body,
        ...(timed ?? (type === "info" ? { autoHideDuration: ACTION_TOAST_MS } : null)),
        endContent: list.length === 1 ? button(list[0]) : createElement(Fragment, null, ...list.map(button)),
        onHide,
      });
      return () => dismiss();
    };
    return {
      info: (body, action, options) => show("info", body, action, options),
      error: (body, action, options) => show("error", body, action, options),
    };
  }, [showToast]);
}
