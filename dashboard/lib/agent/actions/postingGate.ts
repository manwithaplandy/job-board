// The live posting rule on the server (spec S8.1, Task 2.4) for intents from agent views, frames
// and confirm cards. A view hiding a control is not enforcement: a stale page, a code view's frame
// or a replayed confirm token can still send an intent. So before any write or any paid work,
// every job an intent names must pass get_job's gates, read through readJobFactsByIds (the live
// loader's reader, so the gates are not copied): a job that does not exist any more, that the
// user's reviewer has not reviewed, or that their company filter excludes is gone, and an intent
// about it is refused. A closed posting stays readable, but an apply or prep intent for it is
// refused.
import { readJobFactsByIds } from "@/lib/workspaces/liveFacts";
import { intentJobIds, isApplyOrPrepIntent } from "@/lib/agent/surfaces/v2/intentJobs";
import { POSTING_CLOSED, POSTING_GONE } from "@/components/agent/native/liveStates";
import type { ActionIntent } from "@/lib/agent/actions/intents";

/** The fixed line an intent is refused with, or null when every job it names may be acted on. Intents naming no job read nothing. */
export async function postingRefusal(userId: string, intent: ActionIntent): Promise<typeof POSTING_GONE | typeof POSTING_CLOSED | null> {
  const ids = [...new Set(intentJobIds(intent).map(([id]) => id))];
  if (ids.length === 0) return null;
  const facts = await readJobFactsByIds(userId, ids);
  if (ids.some((id) => !Object.hasOwn(facts, id))) return POSTING_GONE;
  if (isApplyOrPrepIntent(intent) && ids.some((id) => facts[id].closed)) return POSTING_CLOSED;
  return null;
}
