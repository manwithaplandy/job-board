// @vitest-environment jsdom
// The shortlist page's board (plan Task 1.5). The server actions are mocked; the page
// itself is checked by reading its source (it must write nothing on render).
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { GenerationTracker } from "@/components/generation/GenerationToastProvider";
import type { GenerationJobView } from "@/lib/generationJobCodec";
import type { ShortlistRow } from "@/lib/workspaces/types";

const actions = vi.hoisted(() => ({
  setShortlistStateAction: vi.fn(),
  refreshSuggestedAction: vi.fn(),
  undoAgentAction: vi.fn(),
  setStageAction: vi.fn(),
  refresh: vi.fn(),
  notifyStarted: vi.fn(),
  trackerRefresh: vi.fn(),
}));
// The global generation tracker: null (as outside its provider) unless a test sets one.
const trackerState = vi.hoisted(() => ({ current: null as GenerationTracker | null }));
vi.mock("@/components/generation/GenerationToastProvider", () => ({ useGenerationTracker: () => trackerState.current }));
vi.mock("@/app/actions/shortlist", () => ({
  setShortlistStateAction: actions.setShortlistStateAction,
  refreshSuggestedAction: actions.refreshSuggestedAction,
}));
vi.mock("@/app/actions/agent", () => ({ undoAgentAction: actions.undoAgentAction }));
vi.mock("@/app/actions/tracker", () => ({ setStageAction: actions.setStageAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: actions.refresh }) }));

import { labelsNotInName } from "@/lib/testing/labelInName";
import { ShortlistBoard } from "./ShortlistBoard";

function row(jobId: string, over: Partial<ShortlistRow> = {}): ShortlistRow {
  return {
    jobId,
    state: "suggested",
    reasonCode: null,
    reasonText: null,
    briefWhy: `Why ${jobId}`,
    briefRisk: `Risk ${jobId}`,
    setBy: "system",
    updatedAt: "2026-11-20T00:00:00.000Z",
    fitScore: 81,
    job: {
      jobId,
      title: `Title ${jobId}`,
      company: "Acme",
      location: "Remote",
      remote: true,
      url: `https://jobs.example.com/${jobId.replace(/:/g, "-")}`,
      firstSeenAt: "2026-11-18T00:00:00.000Z",
      ageDays: 2,
      closed: false,
    },
    ...over,
  };
}

const NO_FILTERS = { verdict: null, minFit: null, remote: false } as const;

// A finished action is known by its result announcement. The server actions revalidate their own
// paths, so the board no longer follows them with a router.refresh() to wait on (main, #89).
// Astryx keeps visually hidden live regions with role="alert" in the page (one per number field, and one on
// <body> that outlives a test's cleanup, emptied before each test below). They are empty until something is
// announced, so main's "no alert" and "the alert says" look at the alerts that say something.
const shownAlerts = () => screen.queryAllByRole("alert").filter((alert) => (alert.textContent ?? "") !== "");
const shownAlert = () => waitFor(() => {
  const shown = shownAlerts();
  expect(shown).toHaveLength(1);
  return shown[0];
});
const announced = (text: string) => waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === text)).toBe(true));

// A press within 400ms of another on a row's action buttons is taken for a double tap and ignored
// (ArmedButton); these tests press one after another, so the clock moves a second per reading.
let now = 0; // never reset: the last press is remembered across tests
beforeEach(async () => {
  // Astryx writes an announcement on a later animation frame, so one made at the end of a test lands after it.
  await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  for (const region of document.querySelectorAll("[data-astryx-live-region]")) region.textContent = "";
  vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  actions.setShortlistStateAction.mockReset().mockResolvedValue(undefined);
  actions.refreshSuggestedAction.mockReset().mockResolvedValue(3);
  actions.undoAgentAction.mockReset().mockResolvedValue({ ok: true });
  actions.setStageAction.mockReset().mockResolvedValue(undefined);
  actions.refresh.mockReset();
  actions.notifyStarted.mockReset();
  actions.trackerRefresh.mockReset();
  trackerState.current = null;
  vi.unstubAllGlobals();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function generation(jobId: string, kind: GenerationJobView["kind"], status: GenerationJobView["status"] = "pending"): GenerationJobView {
  return { id: `gen-${jobId}-${kind}`, jobId, kind, status, error: null, jobTitle: `Title ${jobId}`, company: "Acme", createdAt: "2026-12-07T00:00:00.000Z", updatedAt: "2026-12-07T00:00:00.000Z" };
}
function tracker(over: Partial<GenerationTracker> = {}): GenerationTracker {
  return { pending: [], settledFeed: null, notifyStarted: actions.notifyStarted, refresh: actions.trackerRefresh, ...over };
}
function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

test("Shortlisted and Later rows offer Start preparing, which adds the job to the tracker", async () => {
  render(
    <ShortlistBoard
      rows={[row("gh:acme:1", { state: "shortlisted" }), row("gh:acme:2", { state: "later" })]}
      markers={{}}
      stages={{}}
      browse={[]}
      filters={NO_FILTERS}
      browseError={false}
    />,
  );
  const first = screen.getByRole("article", { name: "Title gh:acme:1" });
  fireEvent.click(within(first).getByRole("button", { name: "Start preparing" }));
  await waitFor(() => expect(actions.setStageAction).toHaveBeenCalledWith("gh:acme:1", "preparing"));
  expect(actions.refresh).not.toHaveBeenCalled();
  const second = screen.getByRole("article", { name: "Title gh:acme:2" });
  expect(within(second).getByRole("button", { name: "Start preparing" })).toBeTruthy();
});

test("a row already on the tracker shows its stage instead of Start preparing", () => {
  render(
    <ShortlistBoard
      rows={[row("gh:acme:1", { state: "shortlisted" })]}
      markers={{}}
      stages={{ "gh:acme:1": "ready" }}
      browse={[]}
      filters={NO_FILTERS}
      browseError={false}
    />,
  );
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  expect(within(card).queryByRole("button", { name: "Start preparing" })).toBeNull();
  expect(within(card).getByText("Tracker: Ready to apply")).toBeTruthy();
});

test("Suggested and Skipped rows do not offer Start preparing", () => {
  render(
    <ShortlistBoard
      rows={[row("gh:acme:1"), row("gh:acme:2", { state: "skipped", setBy: "user", reasonCode: "pay" })]}
      markers={{}}
      browse={[]}
      filters={NO_FILTERS}
      browseError={false}
      skippedOpen
    />,
  );
  expect(screen.queryByRole("button", { name: "Start preparing" })).toBeNull();
});

test("a failed Start preparing says so", async () => {
  actions.setStageAction.mockRejectedValue(new Error("nope"));
  renderBoard([row("gh:acme:1", { state: "shortlisted" })]);
  fireEvent.click(screen.getByRole("button", { name: "Start preparing" }));
  expect(await screen.findByText("That job could not be added to your applications. Try again.")).toBeTruthy();
});

function renderBoard(rows: ShortlistRow[], markers: Record<string, number> = {}) {
  return render(<ShortlistBoard rows={rows} markers={markers} browse={[]} filters={NO_FILTERS} browseError={false} />);
}

test("triage buttons are one tap and need no chat", async () => {
  renderBoard([row("gh:acme:1")]);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  expect(within(card).getByRole("button", { name: "Shortlist" })).toBeTruthy();
  expect(within(card).getByRole("button", { name: "Later" })).toBeTruthy();
  expect(within(card).getByRole("button", { name: "Skip" })).toBeTruthy();
  fireEvent.click(within(card).getByRole("button", { name: "Shortlist" }));
  await waitFor(() => expect(actions.setShortlistStateAction).toHaveBeenCalledWith("gh:acme:1", "shortlisted"));
  // One change at a time: the next press counts once the first has been saved.
  await announced("Shortlisted Title gh:acme:1.");
  expect(actions.refresh).not.toHaveBeenCalled();
  fireEvent.click(within(card).getByRole("button", { name: "Later" }));
  await waitFor(() => expect(actions.setShortlistStateAction).toHaveBeenCalledWith("gh:acme:1", "later"));
});

test("Skip asks for one of the eight user reasons and sends it", async () => {
  renderBoard([row("gh:acme:1")]);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  fireEvent.click(within(card).getByRole("button", { name: "Skip" }));
  expect(actions.setShortlistStateAction).not.toHaveBeenCalled();
  const picker = within(card).getByRole("group", { name: "Why skip this job?" });
  const reasons = within(picker).getAllByRole("button").map((b) => b.textContent);
  expect(reasons).toEqual(["Pay", "Location", "Seniority", "Schedule", "Company", "Tech stack", "Posting too old", "Other", "Cancel"]);
  fireEvent.change(within(card).getByLabelText(/Note/), { target: { value: "Too far" } });
  fireEvent.click(within(picker).getByRole("button", { name: "Location" }));
  await waitFor(() =>
    expect(actions.setShortlistStateAction).toHaveBeenCalledWith("gh:acme:1", "skipped", "location", "Too far"),
  );
});

test("an agent-skipped row shows the reason, the marker and Undo", async () => {
  renderBoard(
    [row("gh:acme:2", { state: "skipped", setBy: "agent", reasonCode: "red_flag", reasonText: "Unpaid trial week" })],
    { "gh:acme:2": 42 },
  );
  // Skipped starts closed: its rows are not on the page until the section is opened.
  expect(screen.queryByRole("article", { name: "Title gh:acme:2" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Skipped/ }));
  const card = screen.getByRole("article", { name: "Title gh:acme:2" });
  expect(within(card).getByText("Red flag")).toBeTruthy();
  expect(within(card).getByText("Unpaid trial week")).toBeTruthy();
  expect(within(card).getByText("by agent")).toBeTruthy();
  fireEvent.click(within(card).getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(actions.undoAgentAction).toHaveBeenCalledWith(42));
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("an undo refused because the row changed says so and leaves the row alone", async () => {
  actions.undoAgentAction.mockResolvedValue({ ok: false, reason: "changed_since" });
  renderBoard([row("gh:acme:2", { state: "later", setBy: "agent" })], { "gh:acme:2": 7 });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("This changed since")).toBeTruthy();
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("a row the user set shows no agent marker", () => {
  renderBoard([row("gh:acme:3", { state: "later", setBy: "user" })], { "gh:acme:3": 9 });
  expect(screen.queryByText("by agent")).toBeNull();
});

test("Compare is enabled only with exactly two rows checked", () => {
  renderBoard([row("gh:acme:1"), row("gh:acme:2"), row("gh:acme:3")]);
  const compareButton = () => screen.queryByRole("button", { name: "Compare" });
  const compareLink = () => screen.queryByRole("link", { name: "Compare" }) as HTMLAnchorElement | null;
  const unavailable = (element: HTMLElement | null) => element?.getAttribute("aria-disabled") === "true";
  expect(unavailable(compareButton())).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Compare Title gh:acme:1" }));
  expect(unavailable(compareButton())).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Compare Title gh:acme:3" }));
  expect(compareButton()).toBeNull();
  expect(compareLink()?.getAttribute("href")).toBe(
    `/?compare=${encodeURIComponent("gh:acme:1")},${encodeURIComponent("gh:acme:3")}`,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Compare Title gh:acme:2" }));
  expect(compareLink()).toBeNull();
  expect(unavailable(compareButton())).toBe(true);
});

test("posting link href equals job.url from the row", () => {
  const r = row("gh:acme:1");
  renderBoard([r]);
  const link = screen.getByRole("link", { name: "Title gh:acme:1" });
  expect(link.getAttribute("href")).toBe(r.job.url);
  expect(link.getAttribute("rel")).toContain("noopener");
});

test("an empty shortlist shows the fixed empty state with a link to the agent", () => {
  renderBoard([]);
  expect(screen.getByText("Nothing on your shortlist yet")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Ask the agent" }).getAttribute("href")).toBe("/");
});

test("Refresh suggestions appears when Suggested is empty and calls the action", async () => {
  renderBoard([row("gh:acme:1", { state: "shortlisted", setBy: "user" })]);
  fireEvent.click(screen.getByRole("button", { name: "Refresh suggestions" }));
  await waitFor(() => expect(actions.refreshSuggestedAction).toHaveBeenCalledTimes(1));
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("Refresh suggestions is not offered while Suggested has rows", () => {
  renderBoard([row("gh:acme:1")]);
  expect(screen.queryByRole("button", { name: "Refresh suggestions" })).toBeNull();
});

test("sections come in the order Suggested, Shortlisted, Later, Skipped, Browse all", () => {
  renderBoard([
    row("gh:acme:4", { state: "skipped", setBy: "user", reasonCode: "pay" }),
    row("gh:acme:3", { state: "later", setBy: "user" }),
    row("gh:acme:2", { state: "shortlisted", setBy: "user" }),
    row("gh:acme:1"),
  ]);
  const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent?.replace(/\s*\d+$/, ""));
  expect(headings).toEqual(["Suggested", "Shortlisted", "Later", "Skipped", "Browse all"]);
});

test("a job URL that is not http(s) renders the title without a link, on rows and browse", () => {
  render(
    <ShortlistBoard
      rows={[row("gh:acme:1", { job: { ...row("gh:acme:1").job, url: "javascript:alert(1)" } })]}
      markers={{}}
      filters={NO_FILTERS}
      browseError={false}
      browse={[{ jobId: "gh:acme:9", title: "Data Engineer", company: "Initech", url: "data:text/html,x", fitScore: 70, pay: null, ageDays: 3 }]}
    />,
  );
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  expect(within(card).queryByRole("link", { name: "Title gh:acme:1" })).toBeNull();
  expect(within(card).getByText("Title gh:acme:1")).toBeTruthy();
  const item = screen.getByRole("article", { name: "Data Engineer" });
  expect(within(item).queryByRole("link", { name: "Data Engineer" })).toBeNull();
  expect(document.querySelector('a[href^="javascript:"], a[href^="data:"]')).toBeNull();
});

test("browse rows show title, company, fit, pay and age, and can be shortlisted", async () => {
  render(
    <ShortlistBoard
      rows={[]}
      markers={{}}
      filters={{ verdict: "approve", minFit: 70, remote: true }}
      browseError={false}
      browse={[{ jobId: "gh:acme:9", title: "Data Engineer", company: "Initech", url: "https://jobs.example.com/9", fitScore: 77.6, pay: "$150k–$180k", ageDays: 3 }]}
    />,
  );
  const item = screen.getByRole("article", { name: "Data Engineer" });
  expect(within(item).getByText("Initech")).toBeTruthy();
  expect(within(item).getByText("78 fit")).toBeTruthy();
  expect(within(item).getByText("$150k–$180k")).toBeTruthy();
  expect(within(item).getByText("3 days old")).toBeTruthy();
  expect(within(item).getByRole("link", { name: "Data Engineer" }).getAttribute("href")).toBe("https://jobs.example.com/9");
  fireEvent.click(within(item).getByRole("button", { name: "Add to shortlist" }));
  await waitFor(() => expect(actions.setShortlistStateAction).toHaveBeenCalledWith("gh:acme:9", "shortlisted"));
  expect((screen.getByLabelText("Minimum fit") as HTMLInputElement).value).toBe("70");
});

test("app/shortlist/page.tsx does not import fillSuggested or any mutation helper", () => {
  const source = readFileSync("app/shortlist/page.tsx", "utf8");
  const imports = [...source.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[0]);
  expect(imports.length).toBeGreaterThan(0);
  for (const line of imports) {
    expect(line).not.toMatch(/fillSuggested|@\/lib\/workspaces\/suggested|setShortlistState\b|undoAction|withUserMutation|withUserPayloadMutation|@\/app\/actions\//);
  }
  expect(source).not.toMatch(/fillSuggested\s*\(/);
});

test("a double press on a triage button changes the row once", async () => {
  // Both presses read the same instant: the second is a double tap's second tap, and is ignored.
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  renderBoard([row("gh:acme:1")]);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  fireEvent.click(within(card).getByRole("button", { name: "Shortlist" }));
  fireEvent.click(within(card).getByRole("button", { name: "Later" }));
  await announced("Shortlisted Title gh:acme:1.");
  expect(actions.setShortlistStateAction).toHaveBeenCalledTimes(1);
  expect(actions.setShortlistStateAction).toHaveBeenCalledWith("gh:acme:1", "shortlisted");
});

test("a failed change says so in an alert and leaves the row where it was", async () => {
  actions.setShortlistStateAction.mockRejectedValue(new Error("nope"));
  renderBoard([row("gh:acme:1")]);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  within(card).getByRole("button", { name: "Shortlist" }).focus();
  fireEvent.click(within(card).getByRole("button", { name: "Shortlist" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((a) => a.textContent === "That change could not be saved. Try again.")).toBe(true));
  expect(actions.refresh).not.toHaveBeenCalled();
  // The button is still there and still has focus: nothing was removed.
  expect(document.activeElement).toBe(within(card).getByRole("button", { name: "Shortlist" }));
});

test("a second failure of the same action puts in a new alert, so it is announced again", async () => {
  actions.setShortlistStateAction.mockRejectedValue(new Error("nope"));
  renderBoard([row("gh:acme:1")]);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  fireEvent.click(within(card).getByRole("button", { name: "Shortlist" }));
  const first = await within(card).findByRole("alert");
  // Past the double-press guard, press again.
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  fireEvent.click(within(card).getByRole("button", { name: "Shortlist" }));
  await waitFor(() => expect(first.isConnected).toBe(false));
  const second = await within(card).findByRole("alert");
  expect(second).not.toBe(first);
  expect(second.textContent).toBe("That change could not be saved. Try again.");
  expect(actions.setShortlistStateAction).toHaveBeenCalledTimes(2);
});

test("the failure alert is inside the row that failed, after its buttons, and in no other row", async () => {
  actions.setShortlistStateAction.mockRejectedValue(new Error("nope"));
  renderBoard([row("gh:acme:1"), row("gh:acme:2")]);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  const other = screen.getByRole("article", { name: "Title gh:acme:2" });
  const shortlist = within(card).getByRole("button", { name: "Shortlist" });
  fireEvent.click(shortlist);
  const alert = await within(card).findByRole("alert");
  expect(alert.textContent).toBe("That change could not be saved. Try again.");
  // After the action row in document order, so the buttons keep their places.
  expect(shortlist.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(other).queryByRole("alert")).toBeNull();
});

test("Skip opens the picker with focus on its note, and Cancel puts focus back on Skip", async () => {
  renderBoard([row("gh:acme:1")]);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  fireEvent.click(within(card).getByRole("button", { name: "Skip" }));
  const note = within(card).getByRole("textbox", { name: /Note/ });
  expect(document.activeElement).toBe(note);
  fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(document.activeElement).toBe(within(card).getByRole("button", { name: "Skip" })));
  expect(actions.setShortlistStateAction).not.toHaveBeenCalled();
});

test("when a refresh moves the row the pressed button was on, focus goes to the row, not to <body>", async () => {
  const before = row("gh:acme:1");
  const view = render(<ShortlistBoard rows={[before]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  within(screen.getByRole("article", { name: "Title gh:acme:1" })).getByRole("button", { name: "Shortlist" }).focus();
  fireEvent.click(screen.getByRole("button", { name: "Shortlist" }));
  await announced("Shortlisted Title gh:acme:1.");
  // The action's own response brings the row back as Shortlisted, which has no Shortlist button.
  view.rerender(<ShortlistBoard rows={[{ ...before, state: "shortlisted" }]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("article", { name: "Title gh:acme:1" })));
});

test("a row moved into the closed Skipped section sends focus to that section's heading", async () => {
  const before = row("gh:acme:1");
  const view = render(<ShortlistBoard rows={[before]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  const card = screen.getByRole("article", { name: "Title gh:acme:1" });
  fireEvent.click(within(card).getByRole("button", { name: "Skip" }));
  fireEvent.click(within(card).getByRole("button", { name: "Pay" }));
  await waitFor(() => expect(actions.setShortlistStateAction).toHaveBeenCalledWith("gh:acme:1", "skipped", "pay", undefined));
  await announced("Skipped Title gh:acme:1 (Pay).");
  view.rerender(<ShortlistBoard rows={[{ ...before, state: "skipped", reasonCode: "pay", setBy: "user" }]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Skipped/ })));
});

test("Skipped is a heading holding the button that opens it, and a closed section renders none of its rows", () => {
  renderBoard([row("gh:acme:1", { state: "skipped", setBy: "user", reasonCode: "pay" })]);
  const heading = screen.getByRole("heading", { level: 2, name: /^Skipped/ });
  const toggle = within(heading).getByRole("button");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("article", { name: "Title gh:acme:1" })).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("article", { name: "Title gh:acme:1" })).toBeTruthy();
});

test("Add to shortlist and Refresh suggestions go through their actions with no extra arguments", async () => {
  render(
    <ShortlistBoard rows={[]} markers={{}} filters={NO_FILTERS} browseError={false}
      browse={[{ jobId: "gh:acme:9", title: "Data Engineer", company: "Initech", url: "https://jobs.example.com/9", fitScore: 70, pay: null, ageDays: 3 }]} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Refresh suggestions" }));
  await waitFor(() => expect(actions.refreshSuggestedAction).toHaveBeenCalledWith());
  await announced("Suggestions refreshed.");
  fireEvent.click(screen.getByRole("button", { name: "Add to shortlist" }));
  await waitFor(() => expect(actions.setShortlistStateAction).toHaveBeenCalledWith("gh:acme:9", "shortlisted"));
});

test("each triage action announces busy, then its result, from a live region outside the buttons", async () => {
  renderBoard([row("gh:acme:1", { state: "shortlisted" })]);
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  await waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === "Saved Title gh:acme:1 for later.")).toBe(true));
  const region = screen.getAllByRole("status").find((r) => r.textContent === "Saved Title gh:acme:1 for later.")!;
  expect(region.closest("button")).toBeNull();
});

// Task M fix round 1, B4: the board's busy flag is one for every action, and the Refresh control read it as its own:
// with Suggested empty, saving a row in another section announced "Refreshing suggestions" beside the board's
// "Saving" and spun the Refresh button. What is pending is now known, and one live region says it.
// What the page's own live regions say now (a busy Astryx button has a region of its own inside it, "Loading").
const statuses = () =>
  screen.getAllByRole("status").filter((r) => r.closest("button, a") === null).map((r) => r.textContent ?? "").filter((text) => text !== "");
function held<T>(value: T) {
  let release: () => void = () => {};
  const promise = new Promise<T>((done) => (release = () => done(value)));
  return { promise, release };
}

test("with Suggested empty, saving a row in another section says Saving and nothing about suggestions; Refresh is not busy", async () => {
  const save = held(undefined);
  actions.setShortlistStateAction.mockReturnValue(save.promise);
  const { container } = renderBoard([row("gh:acme:1", { state: "shortlisted" })]);
  const refresh = screen.getByRole("button", { name: "Refresh suggestions" });
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  // The held action is always released: React holds every later transition behind one that never ends.
  try {
    await waitFor(() => expect(statuses()).toContain("Saving"));
    expect(statuses(), "everything a live region says while the row is saved").toEqual(["Saving"]);
    expect(refresh.getAttribute("aria-busy"), "the Refresh control is not the one that is busy").not.toBe("true");
    const own = [...container.querySelectorAll('[data-workspace-section="suggested"] [role="status"]')].filter((r) => r.closest("button, a") === null);
    expect(own, "the Suggested section has no live region of its own").toEqual([]);
  } finally {
    save.release();
  }
  await announced("Saved Title gh:acme:1 for later.");
  expect(statuses()).toEqual(["Saved Title gh:acme:1 for later."]);
});

test("a refresh says Refreshing suggestions, once, from the board's one live region, then its result", async () => {
  const refreshed = held(3);
  actions.refreshSuggestedAction.mockReturnValue(refreshed.promise);
  renderBoard([row("gh:acme:1", { state: "shortlisted" })]);
  fireEvent.click(screen.getByRole("button", { name: "Refresh suggestions" }));
  try {
    await waitFor(() => expect(statuses()).toContain("Refreshing suggestions"));
    expect(statuses(), "one region, one message: not Saving as well").toEqual(["Refreshing suggestions"]);
    expect(screen.getByRole("button", { name: /Refresh suggestions/ }).getAttribute("aria-busy")).toBe("true");
  } finally {
    refreshed.release();
  }
  await announced("Suggestions refreshed.");
  expect(statuses()).toEqual(["Suggestions refreshed."]);
});

test("Shortlist, Skip, Start preparing, Add to shortlist and Refresh suggestions announce their results", async () => {
  const cases: Array<[() => void, string]> = [
    [() => fireEvent.click(screen.getByRole("button", { name: "Shortlist" })), "Shortlisted Title gh:acme:1."],
    [() => { fireEvent.click(screen.getByRole("button", { name: "Skip" })); fireEvent.click(screen.getByRole("button", { name: "Pay" })); }, "Skipped Title gh:acme:1 (Pay)."],
  ];
  for (const [act, text] of cases) {
    const view = renderBoard([row("gh:acme:1")]);
    act();
    await waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === text)).toBe(true));
    view.unmount();
  }
  const view = renderBoard([row("gh:acme:1", { state: "later", setBy: "user" })]);
  fireEvent.click(screen.getByRole("button", { name: "Start preparing" }));
  await waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === "Title gh:acme:1 is now on your applications at Preparing.")).toBe(true));
  view.unmount();
  render(<ShortlistBoard rows={[]} markers={{}} filters={NO_FILTERS} browseError={false} browse={[{ jobId: "gh:acme:9", title: "Data Engineer", company: "Initech", url: "https://jobs.example.com/9", fitScore: 70, pay: null, ageDays: 3 }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Add to shortlist" }));
  await waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === "Shortlisted Data Engineer.")).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Refresh suggestions" }));
  await waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === "Suggestions refreshed.")).toBe(true));
});

test("the filter form posts verdict, minFit and remote as chosen, and an empty minimum as an empty field", () => {
  const { container } = render(<ShortlistBoard rows={[]} markers={{}} browse={[]} filters={{ verdict: "approve", minFit: 70, remote: true }} browseError={false} />);
  const form = container.querySelector("form")!;
  expect([...new FormData(form).entries()]).toEqual([["verdict", "approve"], ["minFit", "70"], ["remote", "1"]]);
  cleanup();
  const empty = render(<ShortlistBoard rows={[]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  expect([...new FormData(empty.container.querySelector("form")!).entries()]).toEqual([["verdict", ""], ["minFit", ""], ["remote", ""]]);
});

test("text the minimum fit field refused blocks the form", () => {
  const { container } = render(<ShortlistBoard rows={[]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  const input = screen.getByLabelText("Minimum fit");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "7a5" } });
  fireEvent.blur(input);
  const submit = new Event("submit", { bubbles: true, cancelable: true });
  container.querySelector("form")!.dispatchEvent(submit);
  expect(submit.defaultPrevented).toBe(true);
});

test("the arrow keys in the minimum fit field start from what is typed, bring it into range and never wrap", () => {
  const { container } = render(<ShortlistBoard rows={[]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  const input = screen.getByLabelText("Minimum fit") as HTMLInputElement;
  const hidden = () => (container.querySelector('input[name="minFit"]') as HTMLInputElement).value;
  const press = (typed: string, key: string) => {
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.keyDown(input, { key });
    return [input.value, hidden()];
  };
  expect(press("150", "ArrowUp")).toEqual(["100", "100"]);
  expect(press("150", "ArrowDown")).toEqual(["100", "100"]);
  expect(press("1000", "ArrowUp")).toEqual(["100", "100"]);
  expect(press("-5", "ArrowDown")).toEqual(["0", "0"]);
  expect(press("-5", "ArrowUp")).toEqual(["0", "0"]);
  expect(press("", "ArrowUp")).toEqual(["1", "1"]);
  expect(press("", "ArrowDown")).toEqual(["0", "0"]);
  expect(press("100", "ArrowUp")).toEqual(["100", "100"]);
  expect(press("7", "ArrowUp")).toEqual(["8", "8"]);
});

test("Generate résumé posts the job and document, and hands the started generation to the tracker", async () => {
  trackerState.current = tracker();
  const started = generation("lever:acme:1", "resume");
  const fetchMock = stubFetch(202, { generation: started });
  renderBoard([row("lever:acme:1", { state: "shortlisted" })]);
  const card = screen.getByRole("article", { name: "Title lever:acme:1" });
  const group = within(card).getByRole("group", { name: "Documents for Title lever:acme:1" });
  expect(within(group).getByRole("button", { name: "Generate cover letter" })).toBeTruthy();
  expect(within(group).queryByRole("link", { name: "View documents" })).toBeNull();
  fireEvent.click(within(group).getByRole("button", { name: "Generate résumé" }));
  await waitFor(() => expect(actions.notifyStarted).toHaveBeenCalledWith(started));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/documents/generate");
  expect(init.method).toBe("POST");
  expect(JSON.parse(init.body as string)).toEqual({ jobId: "lever:acme:1", document: "resume" });
  expect(shownAlerts()).toEqual([]);
});

test("a started generation the board cannot read asks the tracker to poll instead", async () => {
  trackerState.current = tracker();
  stubFetch(202, { generation: { id: 7 } });
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate cover letter" }));
  await waitFor(() => expect(actions.trackerRefresh).toHaveBeenCalledTimes(1));
  expect(actions.notifyStarted).not.toHaveBeenCalled();
});

test("a job that has a document offers Regenerate, which asks before replacing it", async () => {
  const fetchMock = stubFetch(202, { generation: generation("lever:acme:1", "resume") });
  render(
    <ShortlistBoard
      rows={[row("lever:acme:1", { state: "shortlisted" })]}
      markers={{}}
      documents={{ "lever:acme:1": { resume: true, cover: false } }}
      browse={[]}
      filters={NO_FILTERS}
      browseError={false}
    />,
  );
  const card = screen.getByRole("article", { name: "Title lever:acme:1" });
  expect(within(card).getByRole("button", { name: "Generate cover letter" })).toBeTruthy();
  expect(within(card).getByRole("link", { name: "View documents" }).getAttribute("href")).toBe("/documents");
  fireEvent.click(within(card).getByRole("button", { name: "Regenerate résumé" }));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(card.textContent).toContain("Replace the résumé you have for this job?");
  fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(within(card).getByRole("button", { name: "Regenerate résumé" }));
  fireEvent.click(within(card).getByRole("button", { name: "Regenerate" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ jobId: "lever:acme:1", document: "resume" });
});

test("a double press on the confirmation's Regenerate does not follow View documents, which comes back under the pointer", async () => {
  const fetchMock = stubFetch(202, { generation: generation("lever:acme:1", "resume") });
  render(
    <ShortlistBoard
      rows={[row("lever:acme:1", { state: "shortlisted" })]}
      markers={{}}
      documents={{ "lever:acme:1": { resume: true, cover: false } }}
      browse={[]}
      filters={NO_FILTERS}
      browseError={false}
    />,
  );
  const card = screen.getByRole("article", { name: "Title lever:acme:1" });
  fireEvent.click(within(card).getByRole("button", { name: "Regenerate résumé" }));
  // Both presses read the same instant: the second is a double tap's second tap, landing on the link.
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  fireEvent.click(within(card).getByRole("button", { name: "Regenerate" }));
  const link = within(card).getByRole("link", { name: "View documents" });
  const second = new MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(second);
  expect(second.defaultPrevented, "the second press does not navigate").toBe(true);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  // Past the guard window the link is followed as usual.
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  const later = new MouseEvent("click", { bubbles: true, cancelable: true });
  // jsdom does not navigate; the page's own listener stands in for the browser and records what it would follow.
  let followed: boolean | null = null;
  const listen = (e: Event) => {
    followed = !e.defaultPrevented;
    e.preventDefault();
  };
  document.addEventListener("click", listen);
  link.dispatchEvent(later);
  document.removeEventListener("click", listen);
  expect(followed).toBe(true);
});

test("a refused generation shows the route's own message; a body with none shows the fixed one", async () => {
  stubFetch(429, { error: "You have used this month’s résumé generations.", code: "allowance_exhausted" });
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect((await shownAlert()).textContent).toContain("You have used this month’s résumé generations.");
  cleanup();
  // A signed-out request is redirected to the login page: 200 with HTML, not a 202.
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html></html>", { status: 200 })));
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect((await shownAlert()).textContent).toContain("That document couldn’t be started. Try again.");
  cleanup();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect((await shownAlert()).textContent).toContain("That document couldn’t be started. Try again.");
});

test("a failure sits after the actions it belongs to: a triage failure before the documents group, a generation failure after it", async () => {
  const before = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  actions.setShortlistStateAction.mockRejectedValue(new Error("nope"));
  renderBoard([row("lever:acme:1")]);
  const card = screen.getByRole("article", { name: "Title lever:acme:1" });
  const group = within(card).getByRole("group", { name: "Documents for Title lever:acme:1" });
  fireEvent.click(within(card).getByRole("button", { name: "Shortlist" }));
  const triage = await within(card).findByText("That change could not be saved. Try again.");
  expect(before(within(card).getByRole("button", { name: "Shortlist" }), triage), "after the triage buttons").toBe(true);
  expect(before(triage, group), "before the documents group").toBe(true);
  // A generation's refusal takes the triage failure's place, after the documents group.
  stubFetch(429, { error: "You have used this month’s résumé generations.", code: "allowance_exhausted" });
  fireEvent.click(within(group).getByRole("button", { name: "Generate résumé" }));
  const refusal = await within(card).findByText("You have used this month’s résumé generations.");
  expect(before(group, refusal), "after the documents group").toBe(true);
  expect(within(card).queryByText("That change could not be saved. Try again.")).toBeNull();
  expect(shownAlerts()).toHaveLength(1);
});

test("a posting whose details are still being fetched says so and starts nothing", async () => {
  trackerState.current = tracker();
  stubFetch(202, { payload: { status: "pending" }, message: "Job details are being prepared. Try again shortly." });
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect(await screen.findByText("Job details are being prepared. Try again shortly.")).toBeTruthy();
  expect(shownAlerts()).toEqual([]);
  expect(actions.notifyStarted).not.toHaveBeenCalled();
  expect(actions.trackerRefresh).not.toHaveBeenCalled();
});

test("a pending generation busies its own button; a full application prep busies both", () => {
  trackerState.current = tracker({ pending: [generation("lever:acme:1", "cover"), generation("lever:acme:2", "prepare")] });
  renderBoard([row("lever:acme:1"), row("lever:acme:2"), row("lever:acme:3")]);
  const busy = (jobId: string) =>
    within(screen.getByRole("group", { name: `Documents for Title ${jobId}` }))
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-busy") === "true");
  expect(busy("lever:acme:1")).toEqual([false, true]);
  expect(busy("lever:acme:2")).toEqual([true, true]);
  expect(busy("lever:acme:3")).toEqual([false, false]);
  // A busy button cannot be pressed again. Astryx keeps it focusable (aria-disabled, not the native
  // attribute, so focus does not fall to <body>) and withholds the press.
  const fetchMock = stubFetch(202, { generation: generation("lever:acme:1", "cover") });
  const first = within(screen.getByRole("group", { name: "Documents for Title lever:acme:1" })).getAllByRole("button")[1];
  expect(first.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(first);
  expect(fetchMock).not.toHaveBeenCalled();
});

// Task M fix round 1, D9: a busy document button keeps words on the page (it showed a spinner alone), and its box
// is sized for everything it ever says, so the button beside it does not move when "Generate" becomes "Regenerate".
test("a busy document button reads Generating …, visibly, in a box sized for all of its labels", () => {
  trackerState.current = tracker({ pending: [generation("lever:acme:1", "cover")] });
  renderBoard([row("lever:acme:1")]);
  const [resume, cover] = within(screen.getByRole("group", { name: "Documents for Title lever:acme:1" })).getAllByRole("button");
  const shown = (button: HTMLElement) => button.querySelector(".stable-label > :not(.stable-label__ghost)");
  const ghosts = (button: HTMLElement) => [...button.querySelectorAll(".stable-label__ghost")].map((g) => g.textContent).sort();
  expect(cover.getAttribute("aria-busy")).toBe("true");
  expect(cover.getAttribute("aria-label") ?? cover.textContent).toContain("Generating cover letter…");
  expect(shown(cover)?.textContent).toBe("Generating cover letter…");
  // Nothing hides the words: Astryx's own loading state puts a button's content under aria-hidden and out of view.
  expect(shown(cover)?.closest('[aria-hidden="true"]'), "the words are not hidden").toBeNull();
  expect(ghosts(cover)).toEqual(["Generate cover letter", "Regenerate cover letter"]);
  expect(resume.getAttribute("aria-busy")).not.toBe("true");
  expect(shown(resume)?.textContent).toBe("Generate résumé");
  expect(ghosts(resume)).toEqual(["Generating résumé…", "Regenerate résumé"]);
  expect(labelsNotInName(document.body)).toEqual([]);
});

test("a generation that settles while the board is open reloads the rows", () => {
  trackerState.current = tracker();
  const view = renderBoard([row("lever:acme:1")]);
  expect(actions.refresh).not.toHaveBeenCalled();
  trackerState.current = tracker({ settledFeed: { seq: 1, jobs: [generation("lever:acme:1", "resume", "ready")] } });
  view.rerender(<ShortlistBoard rows={[row("lever:acme:1")]} markers={{}} browse={[]} filters={NO_FILTERS} browseError={false} />);
  expect(actions.refresh).toHaveBeenCalledTimes(1);
});

test("skipped and closed rows offer no generation", () => {
  const open = row("lever:acme:3");
  render(
    <ShortlistBoard
      rows={[
        row("lever:acme:1", { state: "skipped", setBy: "user", reasonCode: "pay" }),
        { ...row("lever:acme:2", { state: "shortlisted" }), job: { ...row("lever:acme:2").job, closed: true } },
        open,
      ]}
      markers={{}}
      browse={[]}
      filters={NO_FILTERS}
      browseError={false}
      skippedOpen
    />,
  );
  expect(screen.getAllByRole("button", { name: "Generate résumé" })).toHaveLength(1);
  expect(within(screen.getByRole("article", { name: "Title lever:acme:3" })).getByRole("button", { name: "Generate résumé" })).toBeTruthy();
});

test("app/shortlist/page.tsx passes each job's existing documents to the board", () => {
  const source = readFileSync("app/shortlist/page.tsx", "utf8");
  expect(source).toContain("listGeneratedDocuments(userId)");
  expect(source).toContain("documents={documents}");
});

// Task M fix round 1, D5 and D8: the Skipped heading's button is named "Skipped 1", and that is what its text reads
// (it read "Skipped1": two words in two elements, drawn apart by a gap, with no space written between them).
test("every control on the board holds the text written inside it in its name, the Skipped heading among them", () => {
  renderBoard([row("gh:acme:4", { state: "skipped", setBy: "user", reasonCode: "pay" }), row("gh:acme:1")]);
  const skipped = screen.getByRole("button", { name: "Skipped 1" });
  expect(skipped.textContent?.replace(/\s+/g, " ").trim()).toBe("Skipped 1");
  expect(labelsNotInName(document.body)).toEqual([]);
  fireEvent.click(skipped);
  expect(labelsNotInName(document.body)).toEqual([]);
});
