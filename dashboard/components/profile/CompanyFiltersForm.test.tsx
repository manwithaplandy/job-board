// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { EMPTY_EXCLUSIONS } from "@/lib/rolefit/companyExclusions";
import type { ProfileRow } from "@/lib/types";
import { CompanyFiltersForm } from "./CompanyFiltersForm";

const mocks = vi.hoisted(() => ({ saveCompanyFilters: vi.fn() }));
vi.mock("@/app/actions/profileSettings", () => ({
  saveCompanyFilters: mocks.saveCompanyFilters,
}));

afterEach(cleanup);

const profile = { company_exclusions: EMPTY_EXCLUSIONS } as ProfileRow;

describe("CompanyFiltersForm", () => {
  test("each facet checkbox is named by its own label and toggles from that label", () => {
    // The checkbox's name is its label's text, so clicking the text toggles the box.
    render(<CompanyFiltersForm profile={profile} />);
    const boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) expect(box.name).toMatch(/^exclude_(industries|sizes|red_flags)$/);
    const software = screen.getByRole<HTMLInputElement>("checkbox", { name: /software/i });
    expect(software.checked).toBe(false);
    fireEvent.click(screen.getByLabelText(/software/i));
    expect(software.checked).toBe(true);
  });

  test("renders every facet group, the country field, and the budget copy", () => {
    const { container } = render(<CompanyFiltersForm profile={profile} />);
    expect(container.textContent).toContain(
      "Excluded companies are removed from your board and never spend your review budget.",
    );
    for (const name of [
      "exclude_industries",
      "exclude_sizes",
      "exclude_red_flags",
      "exclude_countries",
    ]) {
      expect(container.querySelector(`[name="${name}"]`)).not.toBeNull();
    }
  });

  test("checking a facet box + save calls the action with that value and shows Changes saved", async () => {
    mocks.saveCompanyFilters.mockResolvedValue({
      status: "success",
      savedAt: "2026-07-21T00:00:00Z",
    });
    const { container } = render(<CompanyFiltersForm profile={profile} />);

    const industry = container.querySelector<HTMLInputElement>(
      'input[name="exclude_industries"][value="software_internet"]',
    );
    expect(industry).not.toBeNull();
    fireEvent.click(industry!);

    fireEvent.click(screen.getByRole("button", { name: "Save company filters" }));
    await screen.findByText("Changes saved");

    expect(mocks.saveCompanyFilters).toHaveBeenCalledTimes(1);
    const fd = mocks.saveCompanyFilters.mock.calls[0][1] as FormData;
    expect(fd.getAll("exclude_industries")).toContain("software_internet");
  });

  test("renders a field-level error for exclude_countries with aria-invalid + working skip link", async () => {
    mocks.saveCompanyFilters.mockResolvedValue({
      status: "error",
      message: "Check the highlighted fields.",
      fieldErrors: {
        exclude_countries: "Unrecognized country codes: USA",
      },
    });
    const { container } = render(<CompanyFiltersForm profile={profile} />);

    const country = container.querySelector<HTMLInputElement>(
      'input[name="exclude_countries"]',
    );
    expect(country).not.toBeNull();
    // Dirty the form so Save enables, then submit.
    fireEvent.change(country!, { target: { value: "USA" } });
    fireEvent.click(screen.getByRole("button", { name: "Save company filters" }));

    // The error is announced and sits beside the input, which is invalid and points at it.
    await screen.findAllByText("Unrecognized country codes: USA");
    expect(country!.getAttribute("aria-invalid")).toBe("true");
    const described = (country!.getAttribute("aria-describedby") ?? "").split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(described).toContain("Unrecognized country codes: USA");
    expect(country!.id).toBe("exclude_countries");

    // The error summary links to the input's real id.
    const summary = screen.getAllByRole("alert").find((alert) => alert.querySelector("a"));
    expect(summary?.querySelector('a[href="#exclude_countries"]')).not.toBeNull();
  });

  test("pre-checks boxes and fills the country field for already-excluded facets", () => {
    const withExclusions = {
      company_exclusions: {
        industries: ["fintech_finance"],
        countries: ["US", "IN"],
        sizes: ["5000+"],
        redFlagCategories: ["defense_military"],
      },
    } as ProfileRow;
    const { container } = render(<CompanyFiltersForm profile={withExclusions} />);

    const box = container.querySelector<HTMLInputElement>(
      'input[name="exclude_industries"][value="fintech_finance"]',
    );
    expect(box?.checked).toBe(true);
    const unchecked = container.querySelector<HTMLInputElement>(
      'input[name="exclude_industries"][value="software_internet"]',
    );
    expect(unchecked?.checked).toBe(false);
    const country = container.querySelector<HTMLInputElement>('input[name="exclude_countries"]');
    expect(country?.value).toBe("US, IN");
  });
});
