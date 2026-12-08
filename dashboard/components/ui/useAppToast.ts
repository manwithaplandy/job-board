"use client";

import { createElement, useMemo } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";

export interface AppToastAction {
  label: string;
  onAction(): void;
}

/** Takes the toast down early (a superseded Undo, an action that failed). Safe to call twice. */
export type DismissToast = () => void;

export interface AppToastOptions {
  /** How long an action toast stays up, in ms (10s unless given). Hover and focus still pause it. */
  durationMs?: number;
  /** Runs once the toast is taken down, by its action, its close control, its timer or a dismiss. */
  onHide?: () => void;
}

export interface AppToast {
  /** A neutral message, optionally with one action (Undo, View). */
  info(body: string, action?: AppToastAction, options?: AppToastOptions): DismissToast;
  /** A failure, announced assertively. Astryx keeps an error up until it is dismissed. */
  error(body: string, action?: AppToastAction, options?: AppToastOptions): DismissToast;
}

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
    const show = (type: "info" | "error", body: string, action?: AppToastAction, options: AppToastOptions = {}): DismissToast => {
      const onHide = options.onHide ? () => options.onHide?.() : undefined;
      if (!action) return showToast({ type, body, onHide });
      let dismiss: () => void = () => {};
      let done = false;
      const onClick = () => {
        if (done) return;
        done = true;
        action.onAction();
        dismiss();
      };
      dismiss = showToast({
        type,
        body,
        ...(type === "info" ? { autoHideDuration: options.durationMs ?? ACTION_TOAST_MS } : null),
        endContent: createElement(Button, { label: action.label, variant: "ghost", onClick }),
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
