// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { JobDetail, type JobDetailProps } from "./JobDetail";
import type { JobRow } from "@/lib/types";

// Regression guard for the plan-phase-J4 leak: the seniority pill used to render
// `{job.seniority}` raw, so seniority==="unknown" showed a literal lowercase "unknown"
// pill and every seniority rendered lowercase. It now routes through displayEnumLabel
// (shared with the work_arrangement chip) — hidden for "unknown", Title-Cased otherwise.

// fit_score:null keeps hasReview false so ReviewPanel doesn't render;
// the seniority pill lives in the always-rendered header, so this is enough to exercise it.
function makeJob(overrides: Partial<JobRow>): JobRow {
  return {
    id: "job-1",
    title: "Staff Engineer",
    location: "Phoenix, AZ",
    location_canonicals: null,
    remote: null,
    first_seen_at: "2026-07-01T00:00:00.000Z",
    closed_at: null,
    company_name: "Acme",
    ats: "greenhouse",
    human_override: false,
    verdict: null,
    role_category: null,
    seniority: null,
    work_arrangement: null,
    pay_min: null,
    pay_max: null,
    pay_currency: null,
    pay_period: null,
    headcount: null,
    skills_score: null,
    experience_score: null,
    comp_score: null,
    fit_score: null,
    skill_gaps: null,
    ...overrides,
  };
}

const baseProps: Omit<JobDetailProps, "job"> = {
  nowIso: "2026-07-04T00:00:00.000Z",
};

afterEach(() => cleanup());

describe("JobDetail seniority pill", () => {
  test('seniority "unknown" renders no literal "unknown" pill', () => {
    render(<JobDetail job={makeJob({ seniority: "unknown" })} {...baseProps} />);
    expect(screen.queryByText("unknown")).toBeNull();
    expect(screen.queryByText("Unknown")).toBeNull();
  });

  test('seniority "senior" renders a Title-Cased "Senior" pill (not raw lowercase)', () => {
    render(<JobDetail job={makeJob({ seniority: "senior" })} {...baseProps} />);
    expect(screen.getByText("Senior")).toBeTruthy();
    expect(screen.queryByText("senior")).toBeNull();
  });
});

describe("JobDetail — the posting", () => {
  test("an unreviewed role says so and still offers its description and one Apply link", () => {
    render(
      <JobDetail
        job={makeJob({ description: "Build the platform.", url: "https://boards.greenhouse.io/fixture/jobs/1" })}
        {...baseProps}
      />,
    );
    expect(screen.getByText("Not yet reviewed")).toBeTruthy();
    expect(screen.queryByText("Build the platform.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show full job description/ }));
    expect(screen.getByText("Build the platform.")).toBeTruthy();
    const apply = screen.getAllByRole("link", { name: /Apply/ });
    expect(apply).toHaveLength(1);
    expect(apply[0].getAttribute("href")).toBe("https://boards.greenhouse.io/fixture/jobs/1");
    expect(apply[0].getAttribute("rel")).toBe("noopener noreferrer");
  });

  test("a reviewed role shows the fit ring and the review, and still links to the posting", () => {
    const { container } = render(
      <JobDetail
        job={makeJob({ fit_score: 88, skills_score: 90, reasoning: "Strong platform match.", url: "https://boards.greenhouse.io/fixture/jobs/1" })}
        {...baseProps}
      />,
    );
    expect(container.querySelector("[data-fit-score-ring]")).toBeTruthy();
    expect(screen.getByText("Strong platform match.")).toBeTruthy();
    expect(screen.queryByText("Not yet reviewed")).toBeNull();
    expect(screen.getAllByRole("link", { name: /Apply/ })).toHaveLength(1);
  });

  test("it carries no account action: no reject, apply tracking, correction or generation", () => {
    render(<JobDetail job={makeJob({ fit_score: 88, verdict: "approve", human_override: true })} {...baseProps} />);
    expect(screen.queryByRole("button", { name: /Reject|Mark as applied|Correct job details|Prefill|Generate/ })).toBeNull();
    expect(screen.queryByText(/Rejected · you|Applied · you/)).toBeNull();
  });

  test("the detail read's loading and failure show for a role with no review too", () => {
    const onRetryDetail = vi.fn();
    const { rerender } = render(<JobDetail job={makeJob({})} {...baseProps} detailState={{ status: "loading" }} />);
    expect(screen.getByText("Loading full job details")).toBeTruthy();
    rerender(<JobDetail job={makeJob({})} {...baseProps} detailState={{ status: "error" }} onRetryDetail={onRetryDetail} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryDetail).toHaveBeenCalledTimes(1);
  });
});

describe("JobDetail — the restyled pane", () => {
  const reviewed = makeJob({ fit_score: 88, verdict: "approve", skills_score: 90, experience_score: 85, comp_score: 70 });

  test("the fit ring keeps its SVG and its score, and the sub-scores their labels and percentages", () => {
    const { container } = render(<JobDetail {...baseProps} job={reviewed} />);
    expect(container.querySelector("svg[data-fit-score-ring]")).not.toBeNull();
    expect(screen.getByText("88")).toBeTruthy();
    expect(screen.getByText("FIT")).toBeTruthy();
    expect(screen.getAllByText("Skills match").length).toBeGreaterThan(0);
    expect(screen.getAllByText("90%").length).toBeGreaterThan(0);
    expect(screen.getByRole("progressbar", { name: "Skills match" }).getAttribute("aria-valuenow")).toBe("90");
  });

  test("the detail-fetch error offers Retry", () => {
    const onRetryDetail = vi.fn();
    render(<JobDetail {...baseProps} job={reviewed} detailState={{ status: "error" }} onRetryDetail={onRetryDetail} />);
    expect(screen.getByText("Couldn’t load full job details")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryDetail).toHaveBeenCalledOnce();
  });

  test("the full job description is a toggle that says whether it is open", () => {
    render(<JobDetail {...baseProps} job={makeJob({ description: "Build the platform." })} />);
    const toggle = screen.getByRole("button", { name: /Show full job description/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Build the platform.")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText("Build the platform.")).toBeTruthy();
    const hide = screen.getByRole("button", { name: /Hide full job description/ });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(hide);
    expect(screen.queryByText("Build the platform.")).toBeNull();
  });
});
