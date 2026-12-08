"use client";

import { createElement, useMemo } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";

export interface AppToastAction {
  label: string;
  onAction(): void;
}

export interface AppToast {
  /** A neutral message, optionally with one action (Undo, View). */
  info(body: string, action?: AppToastAction): void;
  /** A failure, announced assertively. Astryx keeps an error up until it is dismissed. */
  error(body: string, action?: AppToastAction): void;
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
    const show = (type: "info" | "error", body: string, action?: AppToastAction) => {
      if (!action) {
        showToast({ type, body });
        return;
      }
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
        ...(type === "info" ? { autoHideDuration: ACTION_TOAST_MS } : null),
        endContent: createElement(Button, { label: action.label, variant: "ghost", onClick }),
      });
    };
    return {
      info: (body, action) => show("info", body, action),
      error: (body, action) => show("error", body, action),
    };
  }, [showToast]);
}
