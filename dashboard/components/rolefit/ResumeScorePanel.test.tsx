// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const actions = vi.hoisted(() => ({
  saveResumeScore: vi.fn(async (..._args: unknown[]) => ({ ok: true as const, langfuseSynced: true })),
}));
vi.mock("@/app/actions/resumeScores", () => actions);

import { ResumeScorePanel } from "./ResumeScorePanel";
import type { JobRow } from "@/lib/types";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";

const job = { id: "job-1", company_name: "Acme", title: "Eng" } as unknown as JobRow;
const resume: TailoredResume = {
  name: "Ada", contact: "ada@example.test", headline: "Engineer", summary: "Ships things.",
  skills: ["TypeScript"], experience: [], education: [], certifications: [],
};

beforeEach(() => actions.saveResumeScore.mockClear());
afterEach(cleanup);

/** The 1–5 buttons of the n-th scale (0: grounding, 1: JD relevance). */
const scaleButton = (scale: number, n: number) => screen.getAllByRole("button", { name: String(n) })[scale];
const unavailable = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true";

describe("ResumeScorePanel", () => {
  test("Cancel closes it and puts focus back on Score résumé", () => {
    render(<ResumeScorePanel job={job} resume={resume} isAuthed />);
    fireEvent.click(screen.getByRole("button", { name: /score résumé/i }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /score résumé/i }));
  });

  test("renders nothing for anon", () => {
    const { container } = render(<ResumeScorePanel job={job} resume={resume} isAuthed={false} />);
    expect(container.innerHTML).toBe("");
  });

  test("picking both scores and saving posts them with the comment; the result shows", async () => {
    render(<ResumeScorePanel job={job} resume={resume} isAuthed />);
    fireEvent.click(screen.getByRole("button", { name: /score résumé/i }));
    // Opening puts focus on the first score.
    expect(document.activeElement).toBe(scaleButton(0, 1));
    const save = screen.getByRole("button", { name: "Save score" });
    expect(unavailable(save)).toBe(true);
    fireEvent.click(scaleButton(0, 4));
    expect(scaleButton(0, 4).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(scaleButton(1, 2));
    expect(screen.getByText(/Overall:/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/comment/i), { target: { value: "  Too long  " } });
    expect(unavailable(screen.getByRole("button", { name: "Save score" }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save score" }));
    await waitFor(() => expect(actions.saveResumeScore).toHaveBeenCalledWith("job-1", { grounding: 4, jdRelevance: 2, comment: "Too long" }));
    await waitFor(() => expect(screen.getByText("Score saved.")).toBeTruthy());
  });
});
