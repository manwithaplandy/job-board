"use client";

import type { JobRow } from "@/lib/types";
import { JobDetail, type JobDetailProps } from "./JobDetail";
import { JobList } from "./JobList";

export type VisualBoardStateName = "selected" | "filter-empty" | "loading" | "error-retry" | "long-content";

/**
 * The long-content state's long strings (Astryx plan Task 12, Review Focus 3): what the cards and the detail header
 * must wrap or truncate at 390px and 320px.
 */
export const LONG_CONTENT = {
  title: "Principal Staff Software Engineer, Developer Infrastructure and Build Systems (Platform)",
  company: "Consolidated International Holdings Group",
} as const;

const noop = () => {};
const JOB: JobRow = {
  id: "visual-job-1", title: "Senior Product Engineer", company_name: "Acme Systems",
  location: "Remote", location_canonicals: null, remote: true, first_seen_at: "2026-07-01T00:00:00.000Z", closed_at: null,
  ats: "greenhouse", human_override: false, verdict: "approve", role_category: "engineering",
  seniority: "senior", work_arrangement: "remote", pay_min: 175000, pay_max: 210000,
  pay_currency: "USD", pay_period: "year", headcount: null, skills_score: 94,
  experience_score: 90, comp_score: 91, fit_score: 92, skill_gaps: ["Domain onboarding"],
  url: "https://boards.greenhouse.io/acme/jobs/visual-1",
};
// The long-content job is a public posting like any other: it has an apply link, so the detail draws what the public
// board draws for it, the secondary Apply among it (Task M fix round 1, D7; the state used to add a primary bar of
// its own, a signed-in action the product no longer has).
const LONG_JOB: JobRow = { ...JOB, id: "visual-job-long", title: LONG_CONTENT.title, company_name: LONG_CONTENT.company, ats: "greenhouse", url: "https://boards.greenhouse.io/consolidated/jobs/visual-long" };

function detailProps(state: VisualBoardStateName): Omit<JobDetailProps, "job"> {
  return {
    nowIso: "2026-07-04T00:00:00.000Z",
    detailState: state === "loading" ? { status: "loading" } : state === "error-retry" ? { status: "error" } : undefined,
    onRetryDetail: noop,
  };
}

/** Deterministic visual harness around the same board components used by RolefitBoard. */
export function VisualBoardState({ state }: { state: VisualBoardStateName }) {
  if (state === "filter-empty") {
    return <div className="board-list-pane board-visual"><JobList jobs={[]} selectedId={null} onSelect={noop} onClearFilters={noop} hasUnfilteredJobs /></div>;
  }
  if (state === "long-content") {
    return (
      <div className="board-visual board-visual--split" data-board-story={state}>
        <div className="board-list-pane">
          <JobList jobs={[LONG_JOB]} selectedId={LONG_JOB.id} onSelect={noop} onClearFilters={noop} hasUnfilteredJobs />
        </div>
        <div className="board-detail-pane"><JobDetail job={LONG_JOB} {...detailProps("selected")} /></div>
      </div>
    );
  }
  if (state === "selected") {
    return (
      <div className="board-visual board-visual--split" data-board-story={state}>
        <div className="board-list-pane">
          <JobList jobs={[JOB]} selectedId={JOB.id} onSelect={noop} onClearFilters={noop} hasUnfilteredJobs />
        </div>
        <div className="board-detail-pane"><JobDetail job={JOB} {...detailProps(state)} /></div>
      </div>
    );
  }
  return <div className="board-detail-pane board-visual"><JobDetail job={JOB} {...detailProps(state)} /></div>;
}
