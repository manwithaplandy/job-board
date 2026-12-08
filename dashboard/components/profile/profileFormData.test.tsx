// @vitest-environment jsdom
// Every profile form posts to a server action that reads FormData by key (or is called with
// arguments). Each form is rendered, filled in by label and saved; the FormData the action
// receives has exactly the keys it reads, and a save status or error is announced.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EMPTY_EXCLUSIONS } from "@/lib/rolefit/companyExclusions";
import type { ORModel } from "@/lib/openrouter";
import type { ProfileRow } from "@/lib/types";
import { AdvancedAiForm } from "./AdvancedAiForm";
import { ApplicationDetailsForm } from "./ApplicationDetailsForm";
import { ApplicationPersonalizationForm } from "./ApplicationPersonalizationForm";
import { CompanyFiltersForm } from "./CompanyFiltersForm";
import { JobPreferencesForm } from "./JobPreferencesForm";
import { ResumeSettingsForm } from "./ResumeSettingsForm";

const actions = vi.hoisted(() => ({
  saveAdvancedAiSettings: vi.fn(),
  saveApplicationDetails: vi.fn(),
  saveApplicationPersonalization: vi.fn(),
  saveCompanyFilters: vi.fn(),
  saveJobPreferences: vi.fn(),
  saveResumeSettings: vi.fn(),
}));
vi.mock("@/app/actions/profileSettings", () => actions);

const saved = { status: "success", savedAt: "2026-07-10T12:00:00Z" } as const;
/** Astryx buttons are announced as unavailable (aria-disabled) rather than natively disabled, so focus stays on them. */
const isDisabled = (button: HTMLElement) => (button as HTMLButtonElement).disabled || button.getAttribute("aria-disabled") === "true";

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockResolvedValue(saved);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const keys = (data: FormData) => [...new Set(data.keys())].sort();
const entries = (data: FormData) => Object.fromEntries(data);
const lastPosted = (action: ReturnType<typeof vi.fn>) => action.mock.calls.at(-1)![1] as FormData;
const type = (label: RegExp | string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
/** Native selects change by value; Astryx's Selector is opened and an option clicked. */
async function pick(label: RegExp | string, optionName: string) {
  const control = screen.getByRole("combobox", { name: label });
  if (control instanceof HTMLSelectElement) {
    const option = within(control).getByRole<HTMLOptionElement>("option", { name: optionName });
    fireEvent.change(control, { target: { value: option.value } });
    return;
  }
  fireEvent.click(control);
  const listbox = document.getElementById(control.getAttribute("aria-controls") ?? "")!;
  fireEvent.click(await within(listbox).findByRole("option", { name: optionName, hidden: true }));
}
/** Waits for an alert whose text matches (Astryx keeps an empty body-level alert region, so "any alert" is not enough). */
const alertWith = (text: RegExp) => waitFor(() => expect(screen.getAllByRole("alert").some((alert) => text.test(alert.textContent ?? ""))).toBe(true));
/** An element that is announced politely or assertively. */
const announced = (element: Element | null) => Boolean(element?.closest('[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]'));

const emptyProfile = {
  full_name: null, location: null, email: null, phone: null, links: {},
  work_authorized: null, needs_sponsorship: null,
  eeo_gender: null, eeo_race: null, eeo_veteran: null, eeo_disability: null,
  screening_answers: {},
} as unknown as ProfileRow;

describe("application details", () => {
  test("posts exactly the sixteen keys the action reads, with the values typed", async () => {
    render(<ApplicationDetailsForm profile={emptyProfile} />);
    type(/^Full name/, "Ada Lovelace");
    type("Home location", "London");
    type(/^Email/, "ada@example.com");
    type("Phone", "+44 20 7946 0958");
    type("LinkedIn", "https://linkedin.com/in/ada");
    type("GitHub", "https://github.com/ada");
    type("Portfolio", "https://ada.example.com");
    await pick("Authorized to work?", "Yes");
    await pick("Need sponsorship?", "No");
    type("Notice period", "Two weeks");
    type("Salary expectation", "Market");
    type("Relocation", "Open");
    type("Gender", "Woman");
    type("Race or ethnicity", "Prefer not to say");
    type("Veteran status", "Not a veteran");
    type("Disability status", "Prefer not to say");
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await screen.findByText("Changes saved");

    const data = lastPosted(actions.saveApplicationDetails);
    expect(keys(data)).toEqual([
      "eeo_disability", "eeo_gender", "eeo_race", "eeo_veteran", "email", "full_name", "link_github",
      "link_linkedin", "link_portfolio", "location", "needs_sponsorship", "phone", "screen_notice_period",
      "screen_relocation", "screen_salary_expectation", "work_authorized",
    ]);
    expect(entries(data)).toMatchObject({
      full_name: "Ada Lovelace", email: "ada@example.com", work_authorized: "yes", needs_sponsorship: "no",
      link_linkedin: "https://linkedin.com/in/ada", screen_notice_period: "Two weeks", eeo_gender: "Woman",
    });
  });

  test("a collapsed demographic section still posts its four keys", async () => {
    render(<ApplicationDetailsForm profile={{ ...emptyProfile, eeo_gender: "Woman" } as ProfileRow} />);
    type("Phone", "123");
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await screen.findByText("Changes saved");
    const data = lastPosted(actions.saveApplicationDetails);
    expect(entries(data)).toMatchObject({ eeo_gender: "Woman", eeo_race: "", eeo_veteran: "", eeo_disability: "" });
  });

  test("full name and email show a visible required marker, the others none", () => {
    render(<ApplicationDetailsForm profile={emptyProfile} />);
    const marked = (label: string | RegExp) => /\*|Required/.test((screen.getByLabelText(label) as HTMLInputElement).labels?.[0]?.textContent ?? "");
    expect([marked(/^Full name/), marked(/^Email/)]).toEqual([true, true]);
    for (const label of ["Home location", "Phone", "LinkedIn", "GitHub", "Portfolio", "Notice period"]) expect(marked(label), label).toBe(false);
  });

  test("a field error is announced and the failed save is announced in the summary", async () => {
    actions.saveApplicationDetails.mockResolvedValue({
      status: "error", message: "Check the highlighted fields.", fieldErrors: { email: "Enter a valid email address." },
    });
    render(<ApplicationDetailsForm profile={emptyProfile} />);
    type(/^Email/, "nope");
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await alertWith(/Check the highlighted fields\./);
    expect(announced(screen.getAllByText("Enter a valid email address.")[0])).toBe(true);
  });
});

describe("application personalization", () => {
  test("posts exactly the two writing-preference keys", async () => {
    render(<ApplicationPersonalizationForm profile={{ resume_generation_instructions: null, cover_letter_generation_instructions: null } as ProfileRow} />);
    type("Résumé writing preferences", "Lead with outcomes");
    type("Cover letter writing preferences", "Warm and direct");
    fireEvent.click(screen.getByRole("button", { name: "Save writing preferences" }));
    await screen.findByText("Changes saved");
    const data = lastPosted(actions.saveApplicationPersonalization);
    expect(keys(data)).toEqual(["cover_letter_generation_instructions", "resume_generation_instructions"]);
    expect(entries(data)).toEqual({
      resume_generation_instructions: "Lead with outcomes",
      cover_letter_generation_instructions: "Warm and direct",
    });
  });
});

describe("job preferences", () => {
  test("posts exactly preferred_locations (a JSON array) and company_instructions", async () => {
    render(<JobPreferencesForm profile={{ preferred_locations: ["London"], company_instructions: "Dev tools" } as ProfileRow} locations={[{ location: "London", count: 3 }]} />);
    fireEvent.change(screen.getByLabelText("Companies and industries", { selector: "textarea" }), { target: { value: "Climate" } });
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await screen.findByText("Changes saved");
    const data = lastPosted(actions.saveJobPreferences);
    expect(keys(data)).toEqual(["company_instructions", "preferred_locations"]);
    expect(JSON.parse(String(data.get("preferred_locations")))).toEqual(["London"]);
    expect(data.get("company_instructions")).toBe("Climate");
  });
});

describe("company filters", () => {
  test("posts each ticked box under its group's key, and the countries text", async () => {
    render(<CompanyFiltersForm profile={{ company_exclusions: EMPTY_EXCLUSIONS } as ProfileRow} />);
    const industries = screen.getAllByRole<HTMLInputElement>("checkbox").filter((box) => box.name === "exclude_industries");
    const sizes = screen.getAllByRole<HTMLInputElement>("checkbox").filter((box) => box.name === "exclude_sizes");
    const flags = screen.getAllByRole<HTMLInputElement>("checkbox").filter((box) => box.name === "exclude_red_flags");
    expect([industries.length > 1, sizes.length > 1, flags.length > 1]).toEqual([true, true, true]);
    fireEvent.click(industries[0]);
    fireEvent.click(industries[1]);
    fireEvent.click(sizes[0]);
    fireEvent.click(flags[0]);
    type("Countries to exclude", "IN, unknown");
    fireEvent.click(screen.getByRole("button", { name: "Save company filters" }));
    await screen.findByText("Changes saved");
    const data = lastPosted(actions.saveCompanyFilters);
    expect(keys(data)).toEqual(["exclude_countries", "exclude_industries", "exclude_red_flags", "exclude_sizes"]);
    expect(data.getAll("exclude_industries")).toEqual([industries[0].value, industries[1].value]);
    expect(data.getAll("exclude_sizes")).toEqual([sizes[0].value]);
    expect(data.getAll("exclude_red_flags")).toEqual([flags[0].value]);
    expect(data.get("exclude_countries")).toBe("IN, unknown");
  });

  test("an untouched, unticked form posts only the countries key", async () => {
    render(<CompanyFiltersForm profile={{ company_exclusions: EMPTY_EXCLUSIONS } as ProfileRow} />);
    type("Countries to exclude", "US");
    fireEvent.click(screen.getByRole("button", { name: "Save company filters" }));
    await screen.findByText("Changes saved");
    expect(keys(lastPosted(actions.saveCompanyFilters))).toEqual(["exclude_countries"]);
  });
});

describe("résumé", () => {
  test("posts exactly resume_text and resume_pdf", async () => {
    render(<ResumeSettingsForm profile={{ resume_file_path: null, resume_text: "Old text", updated_at: "2026-07-01T12:00:00.000Z" } as ProfileRow} />);
    fireEvent.click(screen.getByRole("button", { name: /review extracted text/i }));
    fireEvent.change(screen.getByRole("textbox", { name: /reviewed résumé text/i }), { target: { value: "New text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save résumé" }));
    await screen.findByText("Changes saved");
    const data = lastPosted(actions.saveResumeSettings);
    expect(keys(data)).toEqual(["resume_pdf", "resume_text"]);
    expect(data.get("resume_text")).toBe("New text");
    expect((data.get("resume_pdf") as File).size).toBe(0);
  });
});

describe("advanced AI settings", () => {
  const models: ORModel[] = [
    { id: "anthropic/claude-haiku-4.5", name: "Claude Haiku 4.5", pricing: { prompt: "", completion: "" } },
    { id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", pricing: { prompt: "", completion: "" } },
  ];
  const profile = {
    model_stage2: "anthropic/claude-haiku-4.5", model_company: null, model_resume: null, model_cover: null,
    reasoning_effort_resume: null, reasoning_effort_cover: null,
  } as ProfileRow;

  test("posts exactly the four model ids and the two reasoning efforts", async () => {
    render(<AdvancedAiForm profile={profile} models={models} isPro />);
    await pick("Résumé reasoning effort", "Low");
    fireEvent.click(screen.getByRole("button", { name: "Save AI settings" }));
    await screen.findByText("Changes saved");
    const data = lastPosted(actions.saveAdvancedAiSettings);
    expect(keys(data)).toEqual([
      "model_company", "model_cover", "model_resume", "model_stage2", "reasoning_effort_cover", "reasoning_effort_resume",
    ]);
    expect(entries(data)).toEqual({
      model_stage2: "anthropic/claude-haiku-4.5", model_company: "", model_resume: "", model_cover: "",
      reasoning_effort_resume: "low", reasoning_effort_cover: "",
    });
  });

  test("a non-Pro plan with a stored Pro level posts the clamped level, never nothing", async () => {
    render(<AdvancedAiForm profile={{ ...profile, reasoning_effort_cover: "high" } as ProfileRow} models={models} isPro={false} />);
    await pick("Résumé reasoning effort", "Low");
    fireEvent.click(screen.getByRole("button", { name: "Save AI settings" }));
    await screen.findByText("Changes saved");
    expect(lastPosted(actions.saveAdvancedAiSettings).get("reasoning_effort_cover")).toBe("low");
  });
});

describe("save status", () => {
  test("a successful save announces 'Changes saved' and the saving state is announced too", async () => {
    let finish!: (state: typeof saved) => void;
    actions.saveApplicationPersonalization.mockImplementation(() => new Promise((done) => { finish = done; }));
    render(<ApplicationPersonalizationForm profile={{ resume_generation_instructions: null, cover_letter_generation_instructions: null } as ProfileRow} />);
    type("Résumé writing preferences", "x");
    fireEvent.click(screen.getByRole("button", { name: "Save writing preferences" }));
    await screen.findByText("Saving…");
    finish(saved);
    const message = await screen.findByText("Changes saved");
    expect(announced(message)).toBe(true);
    await waitFor(() => expect(isDisabled(screen.getByRole<HTMLButtonElement>("button", { name: "Save writing preferences" }))).toBe(true));
  });

  test("a failed save announces its message as an alert", async () => {
    actions.saveApplicationPersonalization.mockResolvedValue({ status: "error", message: "Changes were not saved. Please try again.", fieldErrors: {} });
    render(<ApplicationPersonalizationForm profile={{ resume_generation_instructions: null, cover_letter_generation_instructions: null } as ProfileRow} />);
    type("Résumé writing preferences", "x");
    fireEvent.click(screen.getByRole("button", { name: "Save writing preferences" }));
    await alertWith(/Changes were not saved\. Please try again\./);
  });
});
