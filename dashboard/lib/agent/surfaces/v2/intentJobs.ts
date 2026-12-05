// Pure helpers over an action intent's job ids, shared by the tree validator (server) and
// the tree renderer (client). Types only: no server module reaches the browser bundle.
import type { ActionIntent } from "@/lib/agent/actions/intents";

/** The job ids an intent names, each with the field path it sits at. */
export function intentJobIds(action: ActionIntent): Array<[string, string]> {
  if (action.name === "compare") return action.jobIds.map((id, k) => [id, `jobIds.${k}`]);
  if ("jobId" in action && typeof action.jobId === "string") return [[action.jobId, "jobId"]];
  return [];
}

/** An intent that prepares an application or marks it applied: not offered for a closed posting. */
export function isApplyOrPrepIntent(action: ActionIntent): boolean {
  return action.name === "application.prepare" || (action.name === "application.set_stage" && action.stage === "applied");
}
