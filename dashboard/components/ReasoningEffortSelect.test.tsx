// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ReasoningEffortSelect } from "@/components/ReasoningEffortSelect";

afterEach(cleanup);

// The options live in a popover jsdom never shows, so they are queried as hidden.
const options = () => screen.getAllByRole("option", { hidden: true });
const posted = (container: HTMLElement, name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value;
const unavailable = (element: HTMLElement) => element.getAttribute("aria-disabled") === "true";

describe("ReasoningEffortSelect", () => {
  test("renders all four levels with Off selected by default", () => {
    const { container } = render(<ReasoningEffortSelect label="Résumé reasoning effort"
      name="reasoning_effort_resume" defaultValue={null} isPro={true} />);
    expect(posted(container, "reasoning_effort_resume")).toBe("");
    expect(screen.getByRole("combobox", { name: "Résumé reasoning effort" }).textContent).toContain("Off (default)");
    expect(options().map((o) => o.textContent)).toEqual(["Off (default)", "Low", "Medium", "High"]);
    // Pro sees no unavailable options and no "(Pro)" suffixes.
    expect(options().some(unavailable)).toBe(false);
    expect(screen.queryByText(/\(Pro\)/)).toBeNull();
  });

  test("non-Pro: medium/high are unavailable and labelled (Pro)", () => {
    render(<ReasoningEffortSelect label="Cover letter reasoning effort"
      name="reasoning_effort_cover" defaultValue={null} isPro={false} />);
    const byLabel = Object.fromEntries(options().map((o) => [o.textContent, o]));
    expect(unavailable(byLabel["Off (default)"])).toBe(false);
    expect(unavailable(byLabel["Low"])).toBe(false);
    expect(unavailable(byLabel["Medium (Pro)"])).toBe(true);
    expect(unavailable(byLabel["High (Pro)"])).toBe(true);
  });

  test("a saved level is preselected", () => {
    const { container } = render(<ReasoningEffortSelect label="Résumé reasoning effort"
      name="reasoning_effort_resume" defaultValue="high" isPro={true} />);
    expect(posted(container, "reasoning_effort_resume")).toBe("high");
    expect(screen.getByRole("combobox", { name: "Résumé reasoning effort" }).textContent).toContain("High");
  });

  test("non-Pro with a stored Pro-only level renders the clamped 'low'", () => {
    // An unavailable selected option would not post, so a save would drop the field → NULL (Off).
    // Render the clamped value the call-time clamp already uses so the form round-trips it.
    const { container } = render(<ReasoningEffortSelect label="Résumé reasoning effort"
      name="reasoning_effort_resume" defaultValue="high" isPro={false} />);
    expect(posted(container, "reasoning_effort_resume")).toBe("low");
  });

  test("choosing a level changes what is posted", () => {
    const { container } = render(<ReasoningEffortSelect label="Résumé reasoning effort"
      name="reasoning_effort_resume" defaultValue={null} isPro={true} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Résumé reasoning effort" }));
    fireEvent.click(screen.getByRole("option", { name: "Medium", hidden: true }));
    expect(posted(container, "reasoning_effort_resume")).toBe("medium");
  });

  test("says what Standard can and cannot choose", () => {
    render(<ReasoningEffortSelect label="Résumé reasoning effort" name="reasoning_effort_resume" defaultValue={null} isPro={false} />);
    expect(screen.getByText("Off or Low on Standard — Medium and High need Pro.")).toBeTruthy();
  });
});
