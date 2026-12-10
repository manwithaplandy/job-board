// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ReviewPanel } from "./ReviewPanel";
import type { JobRow } from "@/lib/types";

// The review panel is read-only: the sub-scores, the reasoning, the red flags and the skill gaps.

const JOB: JobRow = {
  id: "job-1", title: "Staff Engineer", company_name: "Acme", location: "Remote", location_canonicals: null,
  remote: true, first_seen_at: "2026-07-01T00:00:00.000Z", closed_at: null, ats: "greenhouse",
  human_override: false, verdict: "approve", role_category: "Backend", seniority: "senior",
  work_arrangement: "remote", pay_min: null, pay_max: null, pay_currency: null, pay_period: null,
  headcount: null, skills_score: 80, experience_score: 70, comp_score: 60, fit_score: 75,
  skill_gaps: ["Kafka"], red_flags: ["On-call heavy"], reasoning: "Strong backend match.",
  industry: "software_internet", industry_subcategory: "devtools_platforms", confidence: "high",
  experience_match: "match",
};

afterEach(cleanup);

describe("ReviewPanel", () => {
  test("the sub-scores show their labels and percentages", () => {
    render(<ReviewPanel job={JOB} />);
    for (const [label, value] of [["Skills match", "80%"], ["Experience level", "70%"], ["Comp & seniority", "60%"]]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
      expect(screen.getAllByText(value).length).toBeGreaterThan(0);
      // Assistive technology reads each as a progress bar named by its label, with its value.
      expect(screen.getByRole("progressbar", { name: label }).getAttribute("aria-valuenow")).toBe(value.replace("%", ""));
    }
  });

  test("red flags and skill gaps carry their words, not colour alone", () => {
    render(<ReviewPanel job={JOB} />);
    expect(screen.getByText(/red flags/i)).toBeTruthy();
    expect(screen.getByText("On-call heavy")).toBeTruthy();
    expect(screen.getByText(/skill gaps/i)).toBeTruthy();
    expect(screen.getByText("Kafka")).toBeTruthy();
  });

  test("it is read-only: the reasoning shows and there is no correction to make", () => {
    render(<ReviewPanel job={JOB} />);
    expect(screen.getByText("Strong backend match.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
