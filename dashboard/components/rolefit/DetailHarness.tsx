"use client";

import { useState } from "react";
import type { JobRow } from "@/lib/types";
import { DetailErrorBoundary } from "./DetailErrorBoundary";
import { JobDetail } from "./JobDetail";

// The production job detail (JobDetail and the review panel in it) with fixed data, for
// tests/theme/board.spec.ts: layout, wrapping, focus rings and target sizes, which jsdom does
// not reproduce. Retry records itself in [data-testid=posted] and the read then succeeds.
//
// ?state= picks the detail read's state:
//   ready    the description and the apply link have arrived
//   loading  the read is in flight
//   error    the read failed, with Retry
// Options: &noapply=1 the job has no apply link; &unreviewed=1 the job has no review.

export type DetailHarnessState = "ready" | "loading" | "error";

const NOW = "2026-07-30T00:00:00.000Z";
const LONG_COMPANY = "Interplanetary Logistics and Orbital Freight Consolidated Holdings";
const JOB: JobRow = {
  id: "detail-1",
  // Long enough to wrap several times at 390px.
  title: "Principal Software Engineer, Developer Platform Infrastructure and Internal Tooling for Distributed Build Systems",
  company_name: LONG_COMPANY,
  location: "Austin, TX", location_canonicals: null, remote: false,
  first_seen_at: "2026-07-20T00:00:00.000Z", closed_at: null, ats: "greenhouse",
  url: "https://boards.greenhouse.io/interplanetary/jobs/1",
  human_override: false, verdict: "approve", role_category: "Platform", seniority: "principal",
  work_arrangement: "hybrid", pay_min: 210_000, pay_max: 260_000, pay_currency: "USD", pay_period: "year",
  headcount: "1001-5000", skills_score: 94, experience_score: 88, comp_score: 71, fit_score: 92,
  // Long chips on purpose: each must show its whole text in the pane, wrapping, at 390 and 1440.
  skill_gaps: [
    "Bazel remote execution",
    "Kubernetes operators",
    "Production experience operating multi-region remote execution clusters with strict latency budgets",
  ],
  red_flags: ["On-call rotation every third week", "Relocation expected within a year"],
  reasoning: "Strong platform background and build-systems depth; the compensation band sits slightly under your floor.",
  benefits: ["Health, dental and vision", "401(k) match", "Learning budget", "Sixteen weeks of fully paid parental leave for every parent, plus a phased return"],
  requirements: [
    { text: "8+ years building developer infrastructure", met: true },
    { text: "Experience with hermetic build systems (Bazel, Buck or Pants)", met: true },
    { text: "Operated Kubernetes clusters at scale", met: false },
  ],
  about: `${LONG_COMPANY} moves cargo between orbital stations and runs the software that schedules it.`,
  industry: "industrial_hardware", industry_subcategory: "automotive_aerospace_defense", confidence: "high", experience_match: "match",
  description: [
    "About the role",
    "You will own the build and test platform used by four hundred engineers: remote execution, caching, the CI fleet and the tools on top of it.",
    // Some postings include tracking URLs with no natural line breaks inside the identifier.
    `https://jobs.example.org/apply?ref=${"0123456789abcdef".repeat(10)}`,
  ].join("\n\n"),
};

type Posted = Record<string, unknown>;

export interface DetailHarnessOptions {
  noApply?: boolean;
  unreviewed?: boolean;
}

export function DetailHarness({ state, noApply = false, unreviewed = false }: { state: DetailHarnessState } & DetailHarnessOptions) {
  const base: JobRow = {
    ...JOB,
    ...(noApply ? { url: null } : {}),
    ...(unreviewed ? { fit_score: null, skills_score: null, experience_score: null, comp_score: null, verdict: null, reasoning: null } : {}),
  };
  const [posted, setPosted] = useState<Posted[]>([]);
  const [read, setRead] = useState(state);
  // The description arrives with the detail read.
  const shown: JobRow = read === "ready" ? base : { ...base, description: null };
  return (
    <>
      <div className="board-detail-pane" data-testid="detail-harness">
        <DetailErrorBoundary key={shown.id}>
          <JobDetail
            job={shown}
            nowIso={NOW}
            detailState={read === "loading" ? { status: "loading" } : read === "error" ? { status: "error" } : undefined}
            onRetryDetail={() => {
              setPosted((all) => [...all, { action: "retryDetail" }]);
              setRead("ready");
            }}
          />
        </DetailErrorBoundary>
      </div>
      <output data-testid="posted" hidden>{JSON.stringify(posted)}</output>
    </>
  );
}
