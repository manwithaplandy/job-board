"use client";

// The turn status line on the workspace pane (spec 10 S10.2, from spec 08 S6.2): the first line
// of the dock, and only while the workspace pane shows below 1100px, so someone looking at the
// workspace knows what the turn they sent is doing and can get back to its reply. A running turn shows the steps row's
// working label and timer; a finished one says how it ended:
// - "reply": "Reply ready." and "Back to conversation", whatever the turn changed: the user is
//   already looking at the workspace, so there is no view to show them (F6);
// - "none": nothing to say (no turn has ended yet);
// - "error": the turn's error sentence and Retry, when the turn can be resent.
import { Button } from "@astryxdesign/core/Button";
import { Spinner } from "@astryxdesign/core/Spinner";
import { formatElapsed } from "@/lib/agent/steps";

export const REPLY_READY = "Reply ready.";
export const BACK_TO_CONVERSATION = "Back to conversation";

export type ExpandedOutcome = "none" | "reply" | "error";

export function ExpandedStatus({
  active,
  working,
  outcome,
  errorText,
  onBack,
  onRetry,
}: {
  /** The workspace pane is the one on screen. */
  active: boolean;
  /** The running turn's working label and time since it was sent; null when no turn runs. */
  working: { label: string; elapsedMs: number } | null;
  outcome: ExpandedOutcome;
  /** The TurnError sentence, for "error". */
  errorText?: string;
  onBack: () => void;
  /** Null when the failed turn cannot be resent (a refusal took the message back). */
  onRetry: (() => void) | null;
}) {
  if (!active) return null;
  if (working) {
    return (
      <div className="agent-expanded-status" role="status" data-agent="expanded-status">
        <Spinner size="sm" aria-hidden="true" />
        <span className="agent-expanded-status__text">{working.label}</span>
        {/* The Send button's status announces the wait; the ticking time is for the eye only. */}
        <span className="agent-expanded-status__timer" aria-hidden="true">
          {formatElapsed(working.elapsedMs)}
        </span>
      </div>
    );
  }
  if (outcome === "none") return null;
  const [text, action, onAction] =
    outcome === "reply" ? [REPLY_READY, BACK_TO_CONVERSATION, onBack] : [errorText ?? "", onRetry ? "Retry" : null, onRetry];
  return (
    <div className="agent-expanded-status" data-outcome={outcome} role="status" data-agent="expanded-status">
      <span className="agent-expanded-status__text">{text}</span>
      {action && onAction && <Button label={action} variant="secondary" onClick={onAction} />}
    </div>
  );
}
