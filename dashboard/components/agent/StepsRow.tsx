"use client";

// The steps row (spec docs/superpowers/specs/2026-11-27-agent-inline-ui-design.md section
// 7.2): the first child of an assistant message, before every text and view. One toggle
// says what the turn is doing or did; its panel lists the steps grouped by kind. It reads
// as chrome, not as part of the answer.
import { AlertTriangle, Check, ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Spinner } from "@astryxdesign/core/Spinner";
import { formatElapsed, stepsHeadline, type StepSummary, type StepsState } from "@/lib/agent/steps";

export function StepsRow({
  id,
  summary,
  state,
  currentLabel = "Thinking",
  elapsedMs = 0,
  open,
  onToggle,
}: {
  /** A page-unique id; the panel's id is `${id}-panel`. */
  id: string;
  summary: StepSummary;
  state: StepsState;
  /** The working row's label (lib/agent/steps.ts currentStepLabel). */
  currentLabel?: string;
  /** Time since the page sent the turn; shown only while working. */
  elapsedMs?: number;
  open: boolean;
  onToggle: () => void;
}) {
  // A finished answer that called no tool has no row at all. A pending one keeps its row:
  // it is the only sign the reply is still on its way.
  if (state !== "working" && state !== "pending" && summary.total === 0) return null;
  const panelId = `${id}-panel`;
  const label = state === "working" ? currentLabel : stepsHeadline(summary, state);
  // Pending is neutral: no check (it is not done) and no warning (nothing went wrong).
  const iconName = state === "done" ? "check" : state === "pending" ? "refresh" : "warning";
  const stateIcon =
    state === "working" ? (
      <span className="agent-steps__spinner" data-steps-part="spinner">
        <Spinner size="sm" aria-hidden="true" />
      </span>
    ) : (
      <span className="agent-steps__icon" data-steps-icon={iconName}>
        <Icon icon={iconName === "check" ? Check : iconName === "refresh" ? RefreshCw : AlertTriangle} size="sm" color={state === "done" ? "success" : state === "stopped" ? "warning" : "inherit"} />
      </span>
    );
  return (
    <div className="agent-steps" data-steps={state}>
      {/* The label names the toggle, and is all the text inside it: the button's name is its visible label, word
          for word. The time is beside the button, not in it, and for the eye only (the Send button's status
          announces the wait). */}
      <div className="agent-steps__head">
        <Button
          variant="ghost"
          label={label}
          className="agent-steps__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          icon={stateIcon}
          endContent={<Icon icon={open ? ChevronUp : ChevronDown} size="sm" />}
        >
          <span className="agent-steps__label">{label}</span>
        </Button>
        {state === "working" && (
          <span className="agent-steps__timer" aria-hidden="true" data-steps-part="timer">
            {formatElapsed(elapsedMs)}
          </span>
        )}
      </div>
      <ul id={panelId} className="agent-steps__panel" hidden={!open} data-steps-part="panel">
        {summary.groups.map((g) => (
          <li key={g.key}>
            {g.count > 1 ? `${g.label} (${g.count} times)` : g.label}
            {/* Only a working row spins: a call left without a result in a stopped turn never finishes. */}
            {g.running && state === "working" && (
              <span className="agent-steps__spinner agent-steps__spinner--inline" data-steps-part="spinner">
                <Spinner size="sm" aria-hidden="true" />
              </span>
            )}
          </li>
        ))}
        {summary.failures.map((line, i) => (
          <li key={`failed-${i}`} data-step="failed">
            {line}
          </li>
        ))}
        {summary.declined.map((line, i) => (
          <li key={`declined-${i}`} data-step="declined">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}
