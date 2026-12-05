// What a stored view names, and a fingerprint of a review. Pure: no database import, so a
// reducer or client code can import it (liveData.ts re-exports it beside the loader).
import type { GatheredData } from "@/lib/agent/gathered";
import { canonicalJson } from "@/lib/agent/canonicalJson";
import { sha256Base64 } from "@/lib/agent/surfaces/v3/sha256";
import type { StoredBindings } from "@/lib/agent/gatheredSchema";
import type { MetricSpec, ReviewFacts } from "@/lib/workspaces/types";

export interface LiveBindings {
  jobIds: string[]; // job facts to read
  reviewJobIds: string[]; // reviews to read (a subset of or equal to jobIds)
  metricSpecs: Array<MetricSpec | null>; // null: a stored definition that no longer validates
  // Shortlist rows to keep, by job id: a shortlist row's identity is (user, job), so a row
  // removed and set again for the same job is the same member.
  shortlistJobIds: string[] | "all";
  // Application rows to keep, by the application's own id: an application deleted (an undone
  // create) is gone, and a later application for the same job is a different row, not a member.
  applicationIds: string[] | "all";
  profile: boolean;
  memo: boolean;
  documentIds: string[] | "all"; // document metadata to keep, by id
}

/**
 * Bindings of a stored record (a legacy row or a code view): exactly what it names, nothing more.
 * Never "all": a record that named no rows of a kind gets none, so a code view's frame is handed
 * no more of the account than the turn that built it read.
 */
export function bindingsOfGathered(stored: StoredBindings): LiveBindings {
  const g: GatheredData = stored.gathered;
  const bad = new Set(stored.badMetricRefs);
  return {
    jobIds: Object.keys(g.jobs),
    reviewJobIds: Object.keys(g.reviews),
    metricSpecs: g.metrics.map((result, i) => (bad.has(i) ? null : result.spec)),
    shortlistJobIds: g.shortlist.map((r) => r.jobId),
    applicationIds: g.applications.map((r) => r.id),
    profile: g.profile !== null,
    memo: g.memo !== null,
    documentIds: g.documents.map((d) => d.id),
  };
}

/**
 * A hash of a review's assessment: requirements (text and met), verdict, the four scores and
 * the reasoning. "" for no review. Any re-run that changes the assessment changes it.
 */
export function reviewFingerprint(review: ReviewFacts | undefined): string {
  if (!review) return "";
  const assessment = {
    requirements: review.requirements.map((q) => ({ text: q.text, met: q.met })),
    verdict: review.verdict,
    fitScore: review.fitScore,
    skillsScore: review.skillsScore,
    experienceScore: review.experienceScore,
    compScore: review.compScore,
    reasoning: review.reasoning,
  };
  return sha256Base64(JSON.stringify(canonicalJson(assessment)));
}
