// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { JobCard } from "./JobCard";
import type { JobRow } from "@/lib/types";

// Regression guard: an unscored job (fit_score === null, "not yet reviewed") must NOT
// get the red fitColor tint — fitColor(0) bottoms out at the red end of its scale, so an
// unscored card used to read as a misleading RED. It is the muted card with a neutral
// badge, and NO computed oklch fit color anywhere. Scored cards keep the oklch badge.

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

afterEach(() => cleanup());

// The card is an Astryx SelectableCard: a checkbox named for the role, checked when selected.
const card = (checked: boolean) => screen.getByRole("checkbox", { checked });
const cardRoot = () => document.querySelector<HTMLElement>("[data-job-card]")!;

describe("JobCard no-score neutral treatment", () => {
  test("unscored card is the muted card with a neutral badge, no red oklch fit tint", () => {
    render(<JobCard job={makeJob({ fit_score: null })} selected={false} onSelect={vi.fn()} />);

    // The card and its accessible name say it is not yet reviewed; no computed fit colour.
    expect(card(false).getAttribute("aria-label")).toContain("Not yet reviewed");
    expect(cardRoot().outerHTML).not.toContain("oklch");

    // Fit badge shows the em-dash placeholder with no inline (fit) colour.
    const badge = screen.getByText("—");
    expect(badge.getAttribute("style") ?? "").not.toContain("oklch");
  });

  test("scored card keeps the computed oklch fitColor on its score signal", () => {
    render(<JobCard job={makeJob({ fit_score: 82 })} selected={false} onSelect={vi.fn()} />);

    const badge = screen.getByText("82");
    const badgeStyle = badge.getAttribute("style") ?? "";
    expect(badgeStyle).toContain("oklch");
    // Background and text both come from fitColor(82).
    expect(badgeStyle).toMatch(/background:\s*oklch/);
    expect(badgeStyle).toMatch(/color:\s*(#|rgb)/);
  });

  test("scored card confines fit color to the score signal instead of tinting the selectable surface", () => {
    render(<JobCard job={makeJob({ fit_score: 82 })} selected onSelect={vi.fn()} />);

    expect(card(true)).toBeTruthy();
    // The only oklch on the card is the badge's.
    expect(cardRoot().outerHTML.match(/oklch/g)?.length).toBe(1);
    expect(screen.getByText("82").getAttribute("style") ?? "").toContain("oklch");
  });

  test("pressing a card selects it, by pointer and by Enter; pressing the selected card keeps it", () => {
    const onSelect = vi.fn();
    const { rerender } = render(<JobCard job={makeJob({ fit_score: 82 })} selected={false} onSelect={onSelect} />);
    fireEvent.click(card(false));
    expect(onSelect).toHaveBeenLastCalledWith("job-1");
    fireEvent.keyDown(card(false), { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(2);
    rerender(<JobCard job={makeJob({ fit_score: 82 })} selected onSelect={onSelect} />);
    fireEvent.click(card(true));
    expect(onSelect).toHaveBeenLastCalledWith("job-1");
  });
});

describe("JobCard — name and selection", () => {
  test("a card's accessible name carries its fit number", () => {
    render(<JobCard job={makeJob({ fit_score: 74 })} selected={false} onSelect={vi.fn()} />);
    const named = [...screen.queryAllByRole("button", { name: /74/ }), ...screen.queryAllByRole("checkbox", { name: /74/ })];
    expect(named).toHaveLength(1);
  });

  test("the selected card is marked checked or selected", () => {
    render(<JobCard job={makeJob({ fit_score: 74 })} selected onSelect={vi.fn()} />);
    const marked = [...document.querySelectorAll('[aria-checked="true"], [aria-selected="true"]')];
    const checked = [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox], input[type=radio]")].filter((input) => input.checked);
    expect(marked.length + checked.length).toBe(1);
  });
});
