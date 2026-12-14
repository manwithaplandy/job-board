// @vitest-environment jsdom
// The application tracker (plan Task 1.6). The server actions are mocked.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ApplicationEvent, ApplicationRow, Stage } from "@/lib/workspaces/types";

const actions = vi.hoisted(() => ({
  setStageAction: vi.fn(),
  addNoteAction: vi.fn(),
  setNextStepAction: vi.fn(),
  undoAgentAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/app/actions/tracker", () => ({
  setStageAction: actions.setStageAction,
  addNoteAction: actions.addNoteAction,
  setNextStepAction: actions.setNextStepAction,
}));
vi.mock("@/app/actions/agent", () => ({ undoAgentAction: actions.undoAgentAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: actions.refresh }) }));

import { TrackerBoard } from "./TrackerBoard";

let nextId = 1;
function event(over: Partial<ApplicationEvent>): ApplicationEvent {
  return { id: nextId++, kind: "stage", fromStage: null, toStage: null, note: null, actor: "user", createdAt: "2026-11-10T12:00:00.000Z", ...over };
}

function app(jobId: string, stage: Stage, over: Partial<ApplicationRow> = {}): ApplicationRow {
  return {
    id: `app-${jobId}`,
    jobId,
    stage,
    closedReason: stage === "closed" ? "rejected" : null,
    nextStepOn: null,
    updatedAt: "2026-11-10T12:00:00.000Z",
    events: [event({ toStage: stage })],
    documents: { resume: false, cover: false, outdated: false },
    job: {
      jobId,
      title: `Title ${jobId}`,
      company: "Acme",
      location: null,
      remote: true,
      url: `https://jobs.example.com/${jobId.replace(/:/g, "-")}`,
      firstSeenAt: "2026-11-01T00:00:00.000Z",
      ageDays: 9,
      closed: false,
    },
    ...over,
  };
}

let now = 0; // never reset: the last press is remembered across tests
/** The listbox a combobox controls (its aria-controls). */
async function choose(scope: HTMLElement, name: string, option: string) {
  const control = within(scope).getByRole("combobox", { name });
  fireEvent.click(control);
  const popup = await waitFor(() => {
    const id = control.getAttribute("aria-controls");
    const found = id ? document.getElementById(id) : null;
    if (!found) throw new Error("no popup");
    return found;
  });
  const row = await within(popup).findByRole("option", { name: option, hidden: true });
  fireEvent.mouseDown(row);
  fireEvent.click(row);
}
// The server actions revalidate their own page (#89), so nothing calls router.refresh(): a test waits for the
// action and then for the transition around it to end.
async function settled(action: { mock: { calls: unknown[] } }) {
  await waitFor(() => expect(action.mock.calls.length).toBeGreaterThan(0));
  await act(async () => {});
}
const unavailable = (element: HTMLElement) => element.getAttribute("aria-disabled") === "true";

beforeEach(() => {
  // A press within 400ms of another on a row's action buttons is taken for a double tap (ArmedButton).
  vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  nextId = 1;
  actions.setStageAction.mockReset().mockResolvedValue(undefined);
  actions.addNoteAction.mockReset().mockResolvedValue(undefined);
  actions.setNextStepAction.mockReset().mockResolvedValue(undefined);
  actions.undoAgentAction.mockReset().mockResolvedValue({ ok: true });
  actions.refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("the page groups rows by stage in the order preparing..closed and shows stage history", () => {
  const history = [
    event({ toStage: "ready" }),
    event({ fromStage: "ready", toStage: "applied", actor: "agent" }),
    event({ kind: "note", note: "Recruiter screen booked <b>Tuesday</b>" }),
  ];
  render(
    <TrackerBoard
      rows={[
        app("gh:a:6", "closed"),
        app("gh:a:3", "applied", { events: history }),
        app("gh:a:1", "preparing"),
        app("gh:a:5", "offer"),
        app("gh:a:2", "ready"),
        app("gh:a:4", "interviewing"),
      ]}
      markers={{}}
    />,
  );
  const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent?.replace(/\s*\d+$/, ""));
  expect(headings).toEqual(["Preparing", "Ready to apply", "Applied", "Interviewing", "Offer", "Closed"]);
  const applied = screen.getByRole("article", { name: "Title gh:a:3" });
  const items = within(within(applied).getByRole("list", { name: "History" })).getAllByRole("listitem").map((li) => li.textContent);
  expect(items[0]).toContain("Moved to Ready to apply");
  expect(items[1]).toContain("Moved from Ready to apply to Applied");
  expect(items[1]).toContain("agent");
  expect(items[2]).toContain("Recruiter screen booked <b>Tuesday</b>");
  expect(applied.querySelector("b")).toBeNull();
  expect(screen.getByRole("article", { name: "Title gh:a:6" }).textContent).toContain("Rejected");
});

test("a job URL that is not http(s) renders the title without a link", () => {
  const bad = app("gh:acme:1", "preparing");
  render(<TrackerBoard rows={[{ ...bad, job: { ...bad.job, url: "javascript:alert(1)" } }]} markers={{}} />);
  expect(screen.queryByRole("link", { name: "Title gh:acme:1" })).toBeNull();
  expect(screen.getAllByText("Title gh:acme:1").length).toBeGreaterThan(0);
  expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
});

test("after a refresh moves a row (an Undo, say), its controls show the new stage", () => {
  const before = app("gh:a:1", "interviewing");
  const { rerender } = render(<TrackerBoard rows={[before]} markers={{}} />);
  rerender(<TrackerBoard rows={[{ ...before, stage: "applied", updatedAt: "2026-11-11T12:00:00.000Z" }]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  expect(within(card).getByRole("combobox", { name: "Stage" }).textContent).toContain("Applied");
  expect(unavailable(within(card).getByRole("button", { name: "Move" }))).toBe(true);
});

test("after a refresh changes a row's next step in place, the date field shows the new one", () => {
  const before = app("gh:a:1", "applied", { nextStepOn: "2026-12-01" });
  const { rerender } = render(<TrackerBoard rows={[before]} markers={{}} />);
  rerender(<TrackerBoard rows={[{ ...before, nextStepOn: "2026-12-09", updatedAt: "2026-11-11T12:00:00.000Z" }]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  expect((within(card).getByRole("combobox", { name: "Next step on" }) as HTMLInputElement).value).toBe("2026-12-09");
  expect(unavailable(within(card).getByRole("button", { name: "Save date" }))).toBe(true);
});

test("an empty tracker shows the fixed empty state with a link to the shortlist", () => {
  render(<TrackerBoard rows={[]} markers={{}} />);
  expect(screen.getByText("No applications tracked yet")).toBeTruthy();
  // Every way the copy names exists: Start preparing on the shortlist, Mark applied on
  // the board, and the agent.
  expect(
    screen.getByText("Choose Start preparing on a shortlisted job, mark a job applied on your board, or ask the agent to track one."),
  ).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open your shortlist" }).getAttribute("href")).toBe("/shortlist");
});

test("moving a row sends the new stage; closing asks for a reason first", async () => {
  render(<TrackerBoard rows={[app("gh:a:1", "applied")]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  await choose(card, "Stage", "Interviewing");
  fireEvent.click(within(card).getByRole("button", { name: "Move" }));
  await waitFor(() => expect(actions.setStageAction).toHaveBeenCalledWith("gh:a:1", "interviewing"));
  await settled(actions.setStageAction);
  expect(actions.refresh).not.toHaveBeenCalled();

  await choose(card, "Stage", "Closed");
  expect(unavailable(within(card).getByRole("button", { name: "Move" }))).toBe(true);
  await choose(card, "Why it closed", "Withdrawn");
  fireEvent.click(within(card).getByRole("button", { name: "Move" }));
  await waitFor(() => expect(actions.setStageAction).toHaveBeenCalledWith("gh:a:1", "closed", "withdrawn"));
});

test("a note and a next step are saved through their actions", async () => {
  render(<TrackerBoard rows={[app("gh:a:1", "applied")]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  fireEvent.change(within(card).getByRole("textbox", { name: "Add a note" }), { target: { value: "Sent thank-you email" } });
  fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
  await waitFor(() => expect(actions.addNoteAction).toHaveBeenCalledWith("gh:a:1", "Sent thank-you email"));
  await settled(actions.addNoteAction);
  expect(actions.refresh).not.toHaveBeenCalled();
  const date = within(card).getByRole("combobox", { name: "Next step on" });
  fireEvent.change(date, { target: { value: "2026-12-02" } });
  fireEvent.blur(date);
  fireEvent.click(within(card).getByRole("button", { name: "Save date" }));
  await waitFor(() => expect(actions.setNextStepAction).toHaveBeenCalledWith("gh:a:1", "2026-12-02"));
});

test.each(["2028-05-01", ""])("a rejected date cannot save the earlier unsaved next step %j", async (draft) => {
  render(<TrackerBoard rows={[app("gh:a:1", "applied", { nextStepOn: "2027-11-01" })]} markers={{}} />);
  const date = screen.getByRole("combobox", { name: "Next step on" });
  const save = screen.getByRole("button", { name: "Save date" });
  fireEvent.input(date, { target: { value: draft } });
  fireEvent.blur(date);
  expect(unavailable(save)).toBe(false);
  fireEvent.input(date, { target: { value: "02/30/2027" } });
  fireEvent.blur(date);
  fireEvent.click(save);
  expect(actions.setNextStepAction).not.toHaveBeenCalled();
  expect(date.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(date);

  fireEvent.input(date, { target: { value: draft ? "12/31/2027" : "" } });
  fireEvent.blur(date);
  fireEvent.click(save);
  await settled(actions.setNextStepAction);
  expect(actions.setNextStepAction).toHaveBeenCalledWith("gh:a:1", draft ? "2027-12-31" : null);
});

test("documents show for the job, with Outdated when the profile changed", () => {
  render(<TrackerBoard rows={[app("gh:a:1", "applied", { documents: { resume: true, cover: true, outdated: true } })]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  expect(within(card).getByText("Résumé")).toBeTruthy();
  expect(within(card).getByText("Cover letter")).toBeTruthy();
  expect(within(card).getByText("Outdated")).toBeTruthy();
});

test("the agent marker shows when the agent made the latest stage move", async () => {
  render(
    <TrackerBoard
      rows={[
        app("gh:a:1", "applied", { events: [event({ toStage: "ready" }), event({ fromStage: "ready", toStage: "applied", actor: "agent" })] }),
        app("gh:a:2", "applied", { events: [event({ toStage: "applied", actor: "agent" }), event({ fromStage: "applied", toStage: "applied" })] }),
      ]}
      markers={{ "gh:a:1": 5, "gh:a:2": 6 }}
    />,
  );
  const agentCard = screen.getByRole("article", { name: "Title gh:a:1" });
  expect(within(agentCard).getByText("by agent")).toBeTruthy();
  fireEvent.click(within(agentCard).getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(actions.undoAgentAction).toHaveBeenCalledWith(5));
  expect(within(screen.getByRole("article", { name: "Title gh:a:2" })).queryByText("by agent")).toBeNull();
});

test("app/applications/page.tsx imports no mutation helper", () => {
  const source = readFileSync("app/applications/page.tsx", "utf8");
  const imports = [...source.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[0]);
  for (const line of imports) {
    expect(line).not.toMatch(/setApplicationStage|addApplicationNote|setNextStep|appliedCore|withUserMutation|withUserPayloadMutation|@\/app\/actions\//);
  }
});

test("the stage control offers the six stages in order, and Move sends only the stage when the job is not closing", async () => {
  render(<TrackerBoard rows={[app("gh:a:1", "applied")]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  const control = within(card).getByRole("combobox", { name: "Stage" });
  fireEvent.click(control);
  const popup = document.getElementById(control.getAttribute("aria-controls")!)!;
  expect(within(popup).getAllByRole("option", { hidden: true }).map((o) => o.textContent?.trim())).toEqual([
    "Preparing", "Ready to apply", "Applied", "Interviewing", "Offer", "Closed",
  ]);
  await choose(card, "Stage", "Offer");
  fireEvent.click(within(card).getByRole("button", { name: "Move" }));
  await waitFor(() => expect(actions.setStageAction).toHaveBeenCalledTimes(1));
  expect(actions.setStageAction.mock.calls[0]).toEqual(["gh:a:1", "offer"]);
});

test("a double press on Move moves the row once", async () => {
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  render(<TrackerBoard rows={[app("gh:a:1", "applied")]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  await choose(card, "Stage", "Offer");
  const move = within(card).getByRole("button", { name: "Move" });
  fireEvent.click(move);
  fireEvent.click(move);
  await settled(actions.setStageAction);
  expect(actions.setStageAction).toHaveBeenCalledTimes(1);
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("a failed move says so in an alert and the control goes back to the application's real stage", async () => {
  actions.setStageAction.mockRejectedValue(new Error("nope"));
  render(<TrackerBoard rows={[app("gh:a:1", "applied")]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  await choose(card, "Stage", "Offer");
  fireEvent.click(within(card).getByRole("button", { name: "Move" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((a) => a.textContent === "That move could not be saved. Try again.")).toBe(true));
  expect(actions.refresh).not.toHaveBeenCalled();
  expect(within(card).getByRole("combobox", { name: "Stage" }).textContent).toContain("Applied");
});

test("after Move, the row comes back under its new stage with focus on it, not on <body>", async () => {
  const before = app("gh:a:1", "applied");
  const view = render(<TrackerBoard rows={[before]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  await choose(card, "Stage", "Offer");
  within(card).getByRole("button", { name: "Move" }).focus();
  fireEvent.click(within(card).getByRole("button", { name: "Move" }));
  await settled(actions.setStageAction);
  // The action's revalidation remounts the row (its key carries updatedAt) in the Offer section.
  view.rerender(<TrackerBoard rows={[{ ...before, stage: "offer", updatedAt: "2026-11-11T12:00:00.000Z" }]} markers={{}} />);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("article", { name: "Title gh:a:1" })));
});

test("a status shows in words in its row: the stage's section heading and the stage control name it", () => {
  render(<TrackerBoard rows={[app("gh:a:1", "interviewing")]} markers={{}} />);
  const card = screen.getByRole("article", { name: "Title gh:a:1" });
  expect(within(card).getByRole("combobox", { name: "Stage" }).textContent).toContain("Interviewing");
  const section = card.closest("section")!;
  expect(within(section).getByRole("heading", { level: 2 }).textContent).toContain("Interviewing");
});
