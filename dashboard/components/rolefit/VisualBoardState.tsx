"use client";

import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/VStack";
import { Sparkles } from "lucide-react";
import type { JobRow } from "@/lib/types";
import { JobDetail, type JobDetailProps } from "./JobDetail";
import { JobList } from "./JobList";

export type VisualBoardStateName = "selected" | "filter-empty" | "loading" | "error-retry" | "long-content";

/** The long-content state's three long strings (Astryx plan Task 12, Review Focus 3): what the pill-shaped controls and the cards must wrap or truncate at 390px. */
export const LONG_CONTENT = {
  title: "Principal Staff Software Engineer, Developer Infrastructure and Build Systems (Platform)",
  company: "Consolidated International Holdings Group",
  action: "Generate a tailored résumé and cover letter",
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
// The long-content job has no apply link, so the detail draws no "Apply" action and the state's own primary button
// (below) is the view's one main fill.
const LONG_JOB: JobRow = { ...JOB, id: "visual-job-long", title: LONG_CONTENT.title, company_name: LONG_CONTENT.company, ats: "lever", url: null };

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
        <div className="board-detail-pane">
          <VStack gap={4}>
            <Button variant="primary" label={LONG_CONTENT.action} icon={<Icon icon={Sparkles} />} />
            <JobDetail job={LONG_JOB} {...detailProps("selected")} />
          </VStack>
        </div>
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
