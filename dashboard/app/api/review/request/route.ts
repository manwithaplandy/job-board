import { getUserClaims } from "@/lib/auth";
import { getViewerPlan } from "@/lib/subscriptions";
import {
  getMatchingPaused, getLatestReviewRequest, remainingDailyBudget, reviewsChargedToday,
} from "@/lib/reviewRequests";

export const dynamic = "force-dynamic";

// The status of the viewer's latest review request. Authed only — NOT in PUBLIC_PREFIXES.
// A review is requested by the agent's request_review tool (lib/agent/tools/write.ts),
// which enqueues the row the reviewer worker (reviewer/worker.py) consumes; the agent
// page polls this while that request is pending or running.

// GET → latest request status + remaining budget. It only reads: a paused account is
// reported as paused, never resumed.
export async function GET() {
  const claims = await getUserClaims();
  if (!claims) return Response.json({ error: "sign in" }, { status: 401 });
  const userId = claims.id;

  const plan = await getViewerPlan(userId, claims.email);
  const [latest, remaining, reviewedToday, matchingPaused] = await Promise.all([
    getLatestReviewRequest(userId),
    remainingDailyBudget(userId, plan),
    reviewsChargedToday(userId),
    getMatchingPaused(userId),
  ]);
  return Response.json(
    // reviewedToday = the progress figure ("N roles scored so far").
    { status: latest?.status ?? null, remaining, plan, reviewedToday, matchingPaused },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
