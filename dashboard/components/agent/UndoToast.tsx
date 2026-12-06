"use client";

import type { CSSProperties } from "react";
import { toast } from "sonner";
import { undoAgentAction } from "@/app/actions/agent";
import { UNDO_REFUSALS } from "@/components/workspaces/AgentMarker";
import type { ActionIntent } from "@/lib/agent/actions/intents";

/** How long an undo toast stays up (plan Task 1.20). */
export const UNDO_TOAST_MS = 10_000;

// A fixed line per write tool; the model's own words never reach the toast.
const WRITE_TOAST: Readonly<Record<string, string>> = {
  set_shortlist_state: "The agent updated your shortlist.",
  set_application_stage: "The agent moved an application.",
  add_application_note: "The agent added a note to an application.",
  set_analytics_tiles: "The agent changed your pinned analytics.",
  update_document_draft: "The agent edited a cover letter draft.",
  set_resume: "Your résumé was updated.",
};
const WRITE_TOAST_DEFAULT = "The agent made a change.";

// The page that shows what each write tool changed, for the toast's View button. A tool
// with no entry gets no View. set_analytics_tiles has none: no page renders the pinned
// tiles (/analytics is the operator pipeline dashboard), found on the PR preview.
const WRITE_VIEW: Readonly<Record<string, string>> = {
  set_shortlist_state: "/shortlist",
  set_application_stage: "/applications",
  add_application_note: "/applications",
  update_document_draft: "/documents",
  set_resume: "/documents",
};

// The same for the workspace's own write intents (the user pressed a control the agent drew).
const INTENT_VIEW: Readonly<Partial<Record<ActionIntent["name"], string>>> = {
  "shortlist.set": "/shortlist",
  "application.set_stage": "/applications",
};

const own = (table: object, key: string) => Object.prototype.hasOwnProperty.call(table, key);

/** The toast text for a write tool's result. */
export function writeToastText(toolName: string): string {
  return own(WRITE_TOAST, toolName) ? WRITE_TOAST[toolName] : WRITE_TOAST_DEFAULT;
}

/** The page that shows a write tool's change, or null when there is none to link. */
export function writeViewHref(toolName: string): string | null {
  return own(WRITE_VIEW, toolName) ? WRITE_VIEW[toolName] : null;
}

/** The page that shows a workspace intent's change, or null when there is none to link. */
export function intentViewHref(intent: ActionIntent): string | null {
  return INTENT_VIEW[intent.name] ?? null;
}

/** Where a toast's View button goes, and how to get there (the caller's router). */
export type ToastView = { href: string; go: (href: string) => void };

const VIEW_LABEL = "View";

// View rides in sonner's secondary (cancel) slot beside Undo. Sonner's default cancel colours
// assume a light toast; this one sits on the dark --toast-bg, so it is drawn as an outlined
// button in the toast's own text colour.
const SECONDARY_BUTTON_STYLE: CSSProperties = {
  background: "transparent",
  color: "var(--text-on-accent)",
  boxShadow: "inset 0 0 0 1px currentColor",
  fontWeight: 700,
};

/**
 * A sonner toast with a one-tap Undo of one agent write, up for 10 seconds, and a View
 * beside it when the change has a page to show it. Undo calls undoAgentAction; the server
 * re-reads the live row and refuses when it moved on since.
 */
export function showUndoToast({
  text,
  actionId,
  onUndone,
  view,
}: {
  text: string;
  actionId: number;
  onUndone?: () => void;
  view?: ToastView | null;
}): void {
  toast(text, {
    duration: UNDO_TOAST_MS,
    ...(view
      ? { cancel: { label: VIEW_LABEL, onClick: () => view.go(view.href) }, cancelButtonStyle: SECONDARY_BUTTON_STYLE }
      : {}),
    action: {
      label: "Undo",
      onClick: () => {
        void undoAgentAction(actionId).then(
          (result) => {
            if (result.ok) {
              toast("Undone.");
              onUndone?.();
            } else toast(UNDO_REFUSALS[result.reason]);
          },
          () => toast("Undo failed. Try again."),
        );
      },
    },
  });
}

/** A toast with only a View (a change with nothing to undo); a plain toast without one. */
export function showViewToast({ text, view }: { text: string; view?: ToastView | null }): void {
  if (!view) {
    toast(text);
    return;
  }
  toast(text, { duration: UNDO_TOAST_MS, action: { label: VIEW_LABEL, onClick: () => view.go(view.href) } });
}
