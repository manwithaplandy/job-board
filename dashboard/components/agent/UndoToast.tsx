"use client";

import type { AppToast, AppToastAction } from "@/components/ui/useAppToast";
import type { undoAgentAction } from "@/app/actions/agent";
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

/**
 * The key a workspace intent's toast is shown under: its action and its job, so a repeated press of the same control
 * replaces the toast it raised before instead of stacking another over the row (Task 10 fix round 4, B2). An intent
 * with no single job has none.
 */
export function intentToastKey(intent: ActionIntent): string | null {
  return "jobId" in intent && typeof intent.jobId === "string" ? `${intent.name}:${intent.jobId}` : null;
}

/** Where a toast's View button goes, and how to get there (the caller's router). */
export type ToastView = { href: string; go: (href: string) => void };

const viewAction = (view: ToastView): AppToastAction => ({ label: "View", onAction: () => view.go(view.href) });

/**
 * A toast with a one-tap Undo of one agent write, up for 10 seconds, and a View beside it
 * when the change has a page to show it. Undo calls `undo` (undoAgentAction, or the gallery's stub); the server re-reads the
 * live row and refuses when it moved on since. The toast is the app's one toast (useAppToast).
 */
export function showUndoToast(
  toast: AppToast,
  {
    text,
    actionId,
    undo: undoAction,
    onUndone,
    view,
    key,
  }: {
    text: string;
    actionId: number;
    /** Replaces a toast up under the same key (intentToastKey). */
    key?: string;
    /** The agent host's undo (useAgentHost().undo). */
    undo: typeof undoAgentAction;
    onUndone?: () => void;
    view?: ToastView | null;
  },
): void {
  const undo: AppToastAction = {
    label: "Undo",
    onAction: () => {
      void undoAction(actionId).then(
        (result) => {
          if (result.ok) {
            toast.info("Undone.");
            onUndone?.();
          } else toast.info(UNDO_REFUSALS[result.reason]);
        },
        () => toast.error("Undo failed. Try again."),
      );
    },
  };
  toast.info(text, view ? [undo, viewAction(view)] : [undo], { durationMs: UNDO_TOAST_MS, key });
}

/** A toast with only a View (a change with nothing to undo); a plain toast without one. */
export function showViewToast(toast: AppToast, { text, view, key }: { text: string; view?: ToastView | null; key?: string }): void {
  if (!view) {
    toast.info(text, undefined, { key });
    return;
  }
  toast.info(text, [viewAction(view)], { durationMs: UNDO_TOAST_MS, key });
}
