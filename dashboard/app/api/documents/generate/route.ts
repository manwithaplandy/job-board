import { getUserClaims } from "@/lib/auth";
import { isAccountDeleted } from "@/lib/tombstone";
import { parseRequestBody } from "@/lib/jobLifecycle";
import { JOB_ID_RE } from "@/lib/jobIdValidator";
import { startApplicationPrep } from "@/lib/applicationPrep";
import { postingRefusalForJob } from "@/lib/agent/actions/postingGate";
import { POSTING_GONE } from "@/components/agent/native/liveStates";

export const dynamic = "force-dynamic";
// The background generation runs in this function's `after()`: one document is at most
// 2 attempts × 120s plus backoff and the write (lib/applicationPrep.ts), under 300s.
export const maxDuration = 300;

// One tailored document for one job, with no model in the loop: the shortlist card's
// "Generate résumé" and "Generate cover letter" buttons. Any ATS; no prefilled answers
// (that is the agent's application prep, Greenhouse only). Authed only — NOT in
// PUBLIC_PREFIXES. The posting gate is the agent's own: the job must be one the user's
// reviewer has reviewed, visible under their company filter, and still open.
//
// The gate, the reservation, the tracking row and the generation are startApplicationPrep's
// documents mode, shared with the agent's generate_documents tool. Everything the user
// must hear about at once stays synchronous; the 202 returns in milliseconds and the
// client follows the generation through GET /api/generations:
//   401 no session, or an erased account · 400 no jobId or an unknown document
//   404 the job is gone for this user · 409 the posting is closed
//   422 no profile résumé · 202 { payload, message } the posting's details are not ready
//   500 no OpenRouter key · 402 / 429 the money gate, with its machine `code`
//   502 the tracking row failed · 202 { generation } started, or already running
export async function POST(req: Request) {
  const claims = await getUserClaims();
  if (!claims) return Response.json({ error: "Sign in to generate a document." }, { status: 401 });
  const userId = claims.id;
  // No new rows for an erased account whose token has not expired yet.
  if (await isAccountDeleted(userId)) return Response.json({ error: "Sign in to generate a document." }, { status: 401 });

  const { jobId, document } = parseRequestBody(await req.json().catch(() => null));
  if (typeof jobId !== "string" || jobId.length > 300 || !JOB_ID_RE.test(jobId)) {
    return Response.json({ error: "jobId required" }, { status: 400 });
  }
  if (document !== "resume" && document !== "cover") {
    return Response.json({ error: "document must be resume or cover" }, { status: 400 });
  }

  const refusal = await postingRefusalForJob(userId, jobId, { applyOrPrep: true });
  if (refusal !== null) return Response.json({ error: refusal }, { status: refusal === POSTING_GONE ? 404 : 409 });

  const out = await startApplicationPrep(userId, claims.email, jobId, { documents: { target: document } });
  switch (out.status) {
    case "no_resume":
      return Response.json({ error: "Add your résumé first." }, { status: 422 });
    case "unknown_job":
      return Response.json({ error: POSTING_GONE }, { status: 404 });
    case "pending_payload":
      return Response.json(out.body, { status: 202 });
    case "not_configured":
      return Response.json({ error: "Generation is not set up. Try again later." }, { status: 500 });
    case "no_plan":
    case "allowance_exhausted":
      // The gate's own wording, and its machine code for a client that wants to key off it.
      return Response.json({ error: out.gate.error, code: out.gate.code }, { status: out.gate.status });
    case "tracking_failed":
    // Documents mode never refuses an ATS; that status is only in the shared outcome type.
    case "not_greenhouse":
      return Response.json({ error: "That document couldn’t be started. Try again." }, { status: 502 });
    case "already_running":
    case "started":
      return Response.json({ generation: out.generation }, { status: 202 });
  }
}
