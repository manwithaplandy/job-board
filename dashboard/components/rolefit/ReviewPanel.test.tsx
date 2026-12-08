// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const actions = vi.hoisted(() => ({
  saveReviewCorrection: vi.fn(async (..._args: unknown[]) => ({ ok: true as const, langfuseSynced: true })),
}));
vi.mock("@/app/actions/corrections", () => actions);

import { ReviewPanel } from "./ReviewPanel";
import type { JobRow } from "@/lib/types";

// The review panel's "Correct job details" form: each select keeps its options and each score
// its value, and Save posts the whole correction (the chosen values over the job's own) to the
// action. A failed save is announced. Queried by role and label only, so the same test runs
// against any implementation of the selects and number fields.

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

beforeEach(() => actions.saveReviewCorrection.mockClear());
afterEach(cleanup);

/** The listbox a combobox controls (its aria-controls). */
async function popupOf(control: HTMLElement): Promise<HTMLElement> {
  return waitFor(() => {
    const id = control.getAttribute("aria-controls");
    const popup = id ? document.getElementById(id) : null;
    if (!popup) throw new Error("no popup");
    return popup;
  });
}

/** Picks an option by its visible text in the select named `name` (a native select or a listbox popup). */
async function choose(name: RegExp, option: string) {
  const control = screen.getByRole("combobox", { name });
  if (control.tagName === "SELECT") {
    const opt = within(control).getByRole("option", { name: option }) as HTMLOptionElement;
    fireEvent.change(control, { target: { value: opt.value } });
    return;
  }
  fireEvent.click(control);
  const row = await within(await popupOf(control)).findByRole("option", { name: option, hidden: true });
  fireEvent.mouseDown(row);
  fireEvent.click(row);
}

/** The options a select offers, by visible text. */
async function optionsOf(name: RegExp): Promise<string[]> {
  const control = screen.getByRole("combobox", { name });
  if (control.tagName === "SELECT") return within(control).getAllByRole("option").map((o) => o.textContent ?? "");
  fireEvent.click(control);
  const rows = await within(await popupOf(control)).findAllByRole("option", { hidden: true });
  const names = rows.map((o) => (o.textContent ?? "").trim());
  fireEvent.keyDown(control, { key: "Escape" });
  return names;
}

/** A score field: typed, then committed by leaving it. */
function setScore(name: RegExp, value: string) {
  const field = screen.getAllByLabelText(name).find((el) => el.tagName === "INPUT")!;
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

const open = () => fireEvent.click(screen.getByRole("button", { name: "Correct job details" }));

describe("ReviewPanel — the corrections form", () => {
  test("offers each taxonomy's options, with a blank choice first", async () => {
    render(<ReviewPanel job={JOB} isAuthed />);
    open();
    expect(await optionsOf(/^Verdict/)).toEqual(["—", "Approve", "Deny"]);
    expect(await optionsOf(/^Confidence/)).toEqual(["—", "Low", "Medium", "High"]);
    expect(await optionsOf(/^Work arrangement/)).toEqual(["—", "Remote", "Hybrid", "Onsite", "Unknown"]);
  });

  test("Save posts the chosen values over the job's own", async () => {
    const onCorrected = vi.fn();
    render(<ReviewPanel job={JOB} isAuthed onCorrected={onCorrected} />);
    open();
    await choose(/^Verdict/, "Deny");
    await choose(/^Seniority/, "Staff");
    await choose(/^Industry/, "Fintech & Finance");
    await choose(/^Subcategory/, "Fintech, Payments & Crypto");
    setScore(/^Skills/, "55");
    setScore(/^Comp/, "");
    fireEvent.change(screen.getByLabelText(/^Reasoning/), { target: { value: "Payments, not devtools." } });
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: "Misread the industry" } });
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));

    await waitFor(() => expect(actions.saveReviewCorrection).toHaveBeenCalledOnce());
    const [jobId, form] = actions.saveReviewCorrection.mock.calls[0] as [string, Record<string, unknown>];
    expect(jobId).toBe("job-1");
    expect(form).toMatchObject({
      verdict: "deny", seniority: "staff", industry: "fintech_finance", industrySubcategory: "fintech_payments_crypto",
      skillsScore: 55, experienceScore: 70, compScore: null,
      experienceMatch: "match", confidence: "high", roleCategory: "Backend", workArrangement: "remote",
      reasoning: "Payments, not devtools.", note: "Misread the industry",
      redFlags: ["On-call heavy"], skillGaps: ["Kafka"],
    });
    expect(onCorrected).toHaveBeenCalledWith("job-1", form);
    // The form closes and the result is announced.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save correction" })).toBeNull());
    expect(screen.getAllByRole("status").some((el) => el.textContent === "Saved.")).toBe(true);
  });

  test("a failed save is announced and keeps the form open", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    actions.saveReviewCorrection.mockRejectedValueOnce(new Error("database is down"));
    render(<ReviewPanel job={JOB} isAuthed />);
    open();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    });
    await waitFor(() =>
      expect(screen.getAllByRole("status").some((el) => el.textContent === "Save failed: database is down")).toBe(true),
    );
    expect(screen.getByRole("button", { name: "Save correction" })).toBeTruthy();
  });

  // What a score field shows when Save is pressed is what is posted (Task 7 fix round 1).
  for (const [typed, posted] of [["150", 100], ["-5", 0], ["42", 42], ["", null]] as const) {
    test(`a score typed as "${typed}" posts ${posted} and the field shows it`, async () => {
      render(<ReviewPanel job={JOB} isAuthed />);
      open();
      setScore(/^Skills/, typed);
      const field = screen.getAllByLabelText(/^Skills/).find((el) => el.tagName === "INPUT") as HTMLInputElement;
      expect(field.value).toBe(posted == null ? "" : String(posted));
      fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
      await waitFor(() => expect(actions.saveReviewCorrection).toHaveBeenCalledOnce());
      expect((actions.saveReviewCorrection.mock.calls[0] as [string, Record<string, unknown>])[1].skillsScore).toBe(posted);
    });
  }

  test("a score that is not a number goes back to the last value, says why, and Save posts what it shows", async () => {
    render(<ReviewPanel job={JOB} isAuthed />);
    open();
    setScore(/^Skills/, "a7");
    await waitFor(() =>
      expect(screen.getAllByRole("status").some((el) => el.textContent === "Skills must be a number from 0 to 100.")).toBe(true),
    );
    const field = () => screen.getAllByLabelText(/^Skills/).find((el) => el.tagName === "INPUT") as HTMLInputElement;
    expect(field().value).toBe("80");
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(actions.saveReviewCorrection).toHaveBeenCalledOnce());
    expect((actions.saveReviewCorrection.mock.calls[0] as [string, Record<string, unknown>])[1].skillsScore).toBe(80);
  });

  test("a refused score's message stays beside the save's result when Save is pressed straight away", async () => {
    render(<ReviewPanel job={JOB} isAuthed />);
    open();
    setScore(/^Skills/, "a7");
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(actions.saveReviewCorrection).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getAllByRole("status").some((el) => el.textContent === "Saved.")).toBe(true));
    expect(screen.getAllByRole("status").some((el) => el.textContent === "Skills must be a number from 0 to 100.")).toBe(true);
  });

  test("Cancel closes the form without saving", () => {
    render(<ReviewPanel job={JOB} isAuthed />);
    open();
    // Opening puts focus on the form's first field; Cancel puts it back on the opener.
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: /^Verdict/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actions.saveReviewCorrection).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Correct job details" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Correct job details" }));
  });

  test("the sub-scores show their labels and percentages", () => {
    render(<ReviewPanel job={JOB} isAuthed={false} />);
    for (const [label, value] of [["Skills match", "80%"], ["Experience level", "70%"], ["Comp & seniority", "60%"]]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
      expect(screen.getAllByText(value).length).toBeGreaterThan(0);
      // Assistive technology reads each as a progress bar named by its label, with its value.
      expect(screen.getByRole("progressbar", { name: label }).getAttribute("aria-valuenow")).toBe(value.replace("%", ""));
    }
  });

  test("red flags and skill gaps carry their words, not colour alone", () => {
    render(<ReviewPanel job={JOB} isAuthed={false} />);
    expect(screen.getByText(/red flags/i)).toBeTruthy();
    expect(screen.getByText("On-call heavy")).toBeTruthy();
    expect(screen.getByText(/skill gaps/i)).toBeTruthy();
    expect(screen.getByText("Kafka")).toBeTruthy();
  });
});
