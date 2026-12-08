"use client";

import type { JobRow } from "@/lib/types";
import { JobDetail, type JobDetailProps } from "./JobDetail";
import { JobList } from "./JobList";

export type VisualBoardStateName = "selected" | "filter-empty" | "loading" | "error-retry";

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
    return <div className="rf-board-list-pane rf-visual-production-board"><JobList jobs={[]} selectedId={null} onSelect={noop} onClearFilters={noop} hasUnfilteredJobs /></div>;
  }
  if (state === "selected") {
    return (
      <div className="rf-visual-board-composition rf-visual-production-board" data-board-story={state}>
        <div className="rf-board-list-pane">
          <JobList jobs={[JOB]} selectedId={JOB.id} onSelect={noop} onClearFilters={noop} hasUnfilteredJobs />
        </div>
        <div className="rf-board-detail-pane"><JobDetail job={JOB} {...detailProps(state)} /></div>
      </div>
    );
  }
  return <div className="rf-board-detail-pane rf-visual-production-board"><JobDetail job={JOB} {...detailProps(state)} /></div>;
}
