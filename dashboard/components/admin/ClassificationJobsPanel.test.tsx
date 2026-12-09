// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// The panel is a server-seeded monitor; polling never starts here because every
// fixture row is terminal (no pending/running), so tests stay network-free.

vi.mock("@/app/actions/classification", () => ({ cancelClassificationJob: vi.fn() }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ClassificationJobsPanel } from "./ClassificationJobsPanel";
import type { ClassificationJobRow } from "@/lib/classificationJobCodec";

// A real legacy row: pre-summarizer jobs stored the raw repr of an OpenRouter error,
// so the panel must contain blobs like this one (job 2, 2026-08-05) gracefully.
const LEGACY_BLOB =
  "all 500 classifications failed; sample: BadRequestError('Error code: 400 - " +
  "{'error': {'message': 'Provider returned error', 'code': 400, 'metadata': " +
  "{'raw': '{\\n \"error\": {\\n \"code\": 400,\\n \"message\": \"Request contains " +
  "an invalid argument.\",\\n \"status\": \"INVALID_ARGUMENT\"\\n }\\n}', " +
  "'provider_name': 'Google'}}}')";

function row(over: Partial<ClassificationJobRow> = {}): ClassificationJobRow {
  return {
    id: 1,
    status: "error",
    model: "google/gemini-3.5-flash-lite",
    companyCap: 500,
    selectionMode: "unclassified",
    useSerp: false,
    estCost: 0.57,
    processed: 0,
    errored: 500,
    serpQueries: 0,
    actualPromptTokens: 0,
    actualCompletionTokens: 0,
    actualCost: null,
    error: LEGACY_BLOB,
    createdAt: "2026-08-05T21:51:00Z",
    startedAt: "2026-08-05T21:51:30Z",
    finishedAt: "2026-08-05T21:54:30Z",
    ...over,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  refresh.mockReset();
});

describe("ClassificationJobsPanel error display", () => {
  test("a long error is collapsed to a one-line summary with the full text behind a toggle", () => {
    render(<ClassificationJobsPanel initial={[row()]} />);

    // Truncated headline, not the whole blob: starts with the legible lead-in and
    // is ellipsized well short of the full 300+ chars.
    const headline = screen.getByText(/…$/);
    expect(headline.textContent).toMatch(/^all 500 classifications failed/);
    expect(headline.textContent!.length).toBeLessThan(120);

    // The complete original error is one press away, for diagnosis.
    fireEvent.click(headline);
    expect(screen.getByText(/INVALID_ARGUMENT/).textContent).toContain("provider_name");
  });

  test("a short error renders as plain text with no toggle", () => {
    const short = "out of credits: monthly key limit exceeded";
    render(<ClassificationJobsPanel initial={[row({ id: 2, error: short })]} />);
    expect(screen.queryByText(/…$/)).toBeNull();
    expect(screen.getByText(short)).toBeTruthy();
  });

  test("an errorless job renders no error block at all", () => {
    const { container } = render(
      <ClassificationJobsPanel
        initial={[row({ id: 3, status: "done", error: null, processed: 500, errored: 0 })]}
      />,
    );
    expect(screen.queryByText(/…$/)).toBeNull();
    expect(container.textContent).not.toContain("classifications failed");
  });
});

describe("ClassificationJobsPanel target-count refresh", () => {
  test("refreshes the server-rendered launcher counts when a live job settles", async () => {
    vi.useFakeTimers();
    const settled = row({ id: 9, status: "canceled", processed: 2_850, errored: 0, error: null });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ jobs: [settled] }),
    }));

    render(<ClassificationJobsPanel initial={[row({ id: 9, status: "running", error: null })]} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText("canceled")).toBeTruthy();
  });
});

describe("a failed Cancel", () => {
  const live = row({ id: 4, status: "running", processed: 10, errored: 0, error: null, finishedAt: null });
  const NOTICE = "Couldn't cancel the run. Please try again.";

  test("its alert is on a row of its own right under the run's row, spanning the table, and the Cancel button points at it", async () => {
    render(<ClassificationJobsPanel initial={[live, row({ id: 5 })]} cancelAction={async () => { throw new Error("no"); }} loadJobs={async () => null} />);
    const cancel = screen.getByRole("button", { name: "Cancel Unclassified run" });
    expect(cancel.getAttribute("aria-describedby")).toBeNull();
    await act(async () => { fireEvent.click(cancel); });
    const alert = (await screen.findByText(NOTICE)).closest("[role=alert]")!;
    expect(alert).toBeTruthy();
    const noticeRow = alert.closest("tr")!;
    expect(noticeRow.previousElementSibling).toBe(cancel.closest("tr"));
    expect(noticeRow.querySelector("td")!.getAttribute("colspan")).toBe("8");
    expect(cancel.closest("td")!.contains(alert), "not squeezed into the Action cell").toBe(false);
    const described = document.getElementById(cancel.getAttribute("aria-describedby")!);
    expect(described?.textContent).toContain(NOTICE);
  });

  test("a second failure is a new alert, and a success removes it", async () => {
    let fail = true;
    const cancelAction = vi.fn(async () => { if (fail) throw new Error("no"); });
    render(<ClassificationJobsPanel initial={[live]} cancelAction={cancelAction} loadJobs={async () => [{ ...live, status: "canceled" }]} />);
    const press = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel Unclassified run" })); });
    await press();
    const first = (await screen.findByText(NOTICE)).closest("[role=alert]")!;
    await press();
    const second = (await screen.findByText(NOTICE)).closest("[role=alert]")!;
    expect(second).not.toBe(first);
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);
    fail = false;
    await press();
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(cancelAction).toHaveBeenCalledTimes(3);
  });
});

