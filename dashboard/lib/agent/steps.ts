// The steps row's pure half (spec docs/superpowers/specs/2026-11-27-agent-inline-ui-design.md
// sections 7.1 and 7.2): which of a message's tool parts are steps, how they group, and
// the words the row shows. No React here, so the grouping is unit-tested on its own.
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";
import { toolActivityLabel, toolFailureLabel, toolProgressLabel, toolUnfinishedLabel } from "@/lib/agent/toolLabel";
import { POSTING_CLOSED, POSTING_GONE } from "@/components/agent/native/liveStates";

export type StepLine = { key: string; label: string; count: number; running: boolean };
export type StepSummary = { groups: StepLine[]; failures: string[]; declined: string[]; total: number; failed: number };
/**
 * "pending": a stored reply still pending inside AGENT_LIMITS.staleTurnMs that this page is
 * not streaming (a reload mid-turn). The run may still finish, so it reads neither done nor
 * stopped.
 */
export type StepsState = "working" | "done" | "stopped" | "pending";

/** The pending row's text: the page cannot follow a run it did not start, so a reload shows the reply. */
export const STEPS_PENDING_LABEL = "Still working. Reload to see the reply.";

type Part = UIMessage["parts"][number];
type ToolPart = Extract<Part, { toolCallId: string }>;

const BUILT = "Built a view";
const REWORKED = "Reworked a view that did not pass checks";
const SIMPLER = "Showed a simpler view instead";
const REWORKED_EDIT = "Reworked a workspace edit that did not pass checks";

// A prep tool's refusal by the live posting gate (lib/agent/tools/approval.ts, F11).
const postingRefusalSchema = z.object({ status: z.literal("refused"), reason: z.enum(["posting_gone", "posting_closed"]) });

/** The failure line of a step the posting gate refused, or null. */
function postingRefusalLine(part: ToolPart): string | null {
  if (part.state !== "output-available") return null;
  const refused = postingRefusalSchema.safeParse(part.output);
  if (!refused.success) return null;
  return `${toolFailureLabel(getToolName(part))}. ${refused.data.reason === "posting_gone" ? POSTING_GONE : POSTING_CLOSED}`;
}

// present's output, read only for its outcome. "limit" is a result kind, never stored.
const presentOutcomeSchema = z.object({ outcome: z.enum(["valid", "repaired", "invalid", "fallback", "limit"]) });
// edit_workspace's output (workspace/editOutput.ts), read only for its outcome.
const editOutcomeSchema = z.object({ outcome: z.enum(["valid", "repaired", "invalid", "limit"]) });

/** A tool part that has no result yet. */
function isRunning(part: ToolPart): boolean {
  return part.state === "input-streaming" || part.state === "input-available";
}

/**
 * Whether a tool part is a step: every tool part except ask_user (its questions are shown
 * in the answer) and an approval still waiting on, or just answered by, the user (the
 * confirm card speaks for it until it ends).
 */
function isStep(part: ToolPart): boolean {
  if (getToolName(part) === "ask_user") return false;
  return part.state !== "approval-requested" && part.state !== "approval-responded";
}

/** The group a finished or running (not failed, not declined) step joins, or null when it is not counted. */
function groupOf(part: ToolPart): { key: string; label: string } | null {
  const name = getToolName(part);
  if (name === "edit_workspace") {
    const outcome = part.state === "output-available" ? editOutcomeSchema.safeParse(part.output).data?.outcome : undefined;
    // A call refused by the turn's cap changed nothing and is not a step of its own.
    if (outcome === "limit") return null;
    const label = outcome === "invalid" ? REWORKED_EDIT : toolActivityLabel(name);
    return { key: `${name}:${label}`, label };
  }
  if (name !== "present" && name !== "present_visual") return { key: name, label: toolActivityLabel(name) };
  let label = name === "present_visual" ? toolActivityLabel("present_visual") : BUILT;
  if (part.state === "output-available") {
    const outcome = presentOutcomeSchema.safeParse(part.output).data?.outcome;
    if (outcome === "limit") return null;
    if (outcome === "invalid") label = REWORKED;
    else if (outcome === "fallback") label = SIMPLER;
  }
  return { key: `${name}:${label}`, label };
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/**
 * The message's steps, grouped by tool (present and edit_workspace by their outcome) in first-occurrence order.
 * `over`: the turn has ended (done or stopped, not working and not still pending on the server), so a
 * call left without a result never got one: it is listed with the steps that did not work, in its
 * own words (toolUnfinishedLabel), and never under its tool's finished label.
 */
export function summarizeSteps(parts: UIMessage["parts"], opts: { over?: boolean } = {}): StepSummary {
  const groups: StepLine[] = [];
  const failures: string[] = [];
  const declined: string[] = [];
  for (const part of parts) {
    if (!isToolUIPart(part) || !isStep(part)) continue;
    const name = getToolName(part);
    if (part.state === "output-error") {
      failures.push(toolFailureLabel(name));
      continue;
    }
    if (opts.over === true && isRunning(part)) {
      failures.push(toolUnfinishedLabel(name));
      continue;
    }
    const refusal = postingRefusalLine(part);
    if (refusal !== null) {
      failures.push(refusal);
      continue;
    }
    if (part.state === "output-denied") {
      declined.push(`You declined: ${lowerFirst(toolActivityLabel(name))}`);
      continue;
    }
    const group = groupOf(part);
    if (!group) continue;
    const line = groups.find((g) => g.key === group.key);
    if (line) {
      line.count += 1;
      line.running ||= isRunning(part);
    } else {
      groups.push({ ...group, count: 1, running: isRunning(part) });
    }
  }
  const counted = groups.reduce((sum, g) => sum + g.count, 0);
  return { groups, failures, declined, total: counted + failures.length + declined.length, failed: failures.length };
}

/** The working row's label: what the turn is doing right now. */
export function currentStepLabel(parts: UIMessage["parts"]): string {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (isToolUIPart(part) && isStep(part) && isRunning(part)) return toolProgressLabel(getToolName(part));
  }
  const last = parts.at(-1);
  if (last && last.type === "text" && last.text.trim() !== "") return "Writing the answer";
  return "Thinking";
}

function steps(n: number): string {
  return n === 1 ? "1 step" : `${n} steps`;
}

/** The collapsed row's text for a finished, stopped or still-pending turn. */
export function stepsHeadline(summary: StepSummary, state: StepsState): string {
  if (state === "pending") return STEPS_PENDING_LABEL;
  if (state === "stopped") return `Stopped after ${steps(summary.total)}`;
  const head = `Worked through ${steps(summary.total)}`;
  return summary.failed > 0 ? `${head}, ${summary.failed} did not work` : head;
}

/** Elapsed time as m:ss ("0:00", "1:05", "12:40"); anything not a positive number reads 0:00. */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
