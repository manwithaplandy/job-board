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

beforeEach(() => {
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
afterEach(cleanup);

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
  await waitFor(() => expect(actions.refresh).toHaveBeenCalled());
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
  const card = screen.getByRole("article", { name: "Title gh:acme:2" });
  expect(within(card).getByText("Red flag")).toBeTruthy();
  expect(within(card).getByText("Unpaid trial week")).toBeTruthy();
  expect(within(card).getByText("by agent")).toBeTruthy();
  fireEvent.click(within(card).getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(actions.undoAgentAction).toHaveBeenCalledWith(42));
  await waitFor(() => expect(actions.refresh).toHaveBeenCalled());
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
  const compareButton = () => screen.queryByRole("button", { name: "Compare" }) as HTMLButtonElement | null;
  const compareLink = () => screen.queryByRole("link", { name: "Compare" }) as HTMLAnchorElement | null;
  expect(compareButton()?.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Compare Title gh:acme:1" }));
  expect(compareButton()?.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Compare Title gh:acme:3" }));
  expect(compareButton()).toBeNull();
  expect(compareLink()?.getAttribute("href")).toBe(
    `/?compare=${encodeURIComponent("gh:acme:1")},${encodeURIComponent("gh:acme:3")}`,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Compare Title gh:acme:2" }));
  expect(compareLink()).toBeNull();
  expect(compareButton()?.disabled).toBe(true);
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
  await waitFor(() => expect(actions.refresh).toHaveBeenCalled());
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
  expect(screen.queryByRole("alert")).toBeNull();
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

test("a refused generation shows the route's own message; a body with none shows the fixed one", async () => {
  stubFetch(429, { error: "You have used this month’s résumé generations.", code: "allowance_exhausted" });
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect((await screen.findByRole("alert")).textContent).toContain("You have used this month’s résumé generations.");
  cleanup();
  // A signed-out request is redirected to the login page: 200 with HTML, not a 202.
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html></html>", { status: 200 })));
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect((await screen.findByRole("alert")).textContent).toContain("That document couldn’t be started. Try again.");
  cleanup();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect((await screen.findByRole("alert")).textContent).toContain("That document couldn’t be started. Try again.");
});

test("a posting whose details are still being fetched says so and starts nothing", async () => {
  trackerState.current = tracker();
  stubFetch(202, { payload: { status: "pending" }, message: "Job details are being prepared. Try again shortly." });
  renderBoard([row("lever:acme:1")]);
  fireEvent.click(screen.getByRole("button", { name: "Generate résumé" }));
  expect(await screen.findByText("Job details are being prepared. Try again shortly.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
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
  const first = within(screen.getByRole("group", { name: "Documents for Title lever:acme:1" })).getAllByRole("button")[1];
  expect((first as HTMLButtonElement).disabled).toBe(true);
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
