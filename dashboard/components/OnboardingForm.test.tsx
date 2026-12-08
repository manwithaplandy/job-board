// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { OnboardingForm } from "./OnboardingForm";

afterEach(cleanup);

describe("OnboardingForm shared typography", () => {
  test("renders globally styled picker and upload metadata hooks on the real onboarding surface", () => {
    render(<OnboardingForm action={async () => null} locationOptions={[{ location: "London", count: 2 }]} />);
    expect(screen.getByText(/Locations to include/).classList).toContain("rf-picker-label");
    expect(screen.getByRole("combobox").classList).toContain("rf-picker-input");
    expect(screen.getByText("No file chosen").classList).toContain("resume-upload-filename");
    // The submit button (Astryx) carries its own status region for its loading state.
    expect(screen.getAllByRole("status").filter((status) => status.classList.contains("resume-upload-status"))).toHaveLength(1);

    const globalCss = readFileSync("app/globals.css", "utf8");
    expect(globalCss).toMatch(/\.rf-picker-label, \.rf-picker-input, \.rf-picker-listbox\s*\{[^}]*font-size:\s*13px/s);
    expect(globalCss).toMatch(/\.rf-picker-chip\s*\{[^}]*font-size:\s*12px/s);
    expect(globalCss).toMatch(/\.resume-upload-filename\s*\{[^}]*font-size:\s*12\.5px/s);
  });

  test("gives the picker input a full-size touch target and a programmatic label", () => {
    // The 13px picker type plus 11px padding rendered a ~39px combobox on onboarding,
    // under the 44px target the authenticated visual contract enforces.
    render(<OnboardingForm action={async () => null} locationOptions={[{ location: "London", count: 2 }]} />);
    expect(screen.getByRole("combobox", { name: /Locations to include/ }).classList).toContain("rf-picker-input");
    const globalCss = readFileSync("app/globals.css", "utf8");
    expect(globalCss).toMatch(/\.rf-picker-input\s*\{[^}]*min-height:\s*var\(--control-height\)/s);
  });
});
