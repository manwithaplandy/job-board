// @vitest-environment jsdom
// The "What I'm looking for" page (plan Task 1.8). The server actions are mocked.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyMemoDoc } from "@/lib/workspaces/memoSchema";
import type { MemoDoc, MemoProposal, MemoVersion } from "@/lib/workspaces/types";

const actions = vi.hoisted(() => ({
  saveMemoAction: vi.fn(),
  resolveProposalAction: vi.fn(),
  restoreMemoAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/app/actions/memo", () => ({
  saveMemoAction: actions.saveMemoAction,
  resolveProposalAction: actions.resolveProposalAction,
  restoreMemoAction: actions.restoreMemoAction,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: actions.refresh }) }));

import { MemoDiffCard } from "./MemoDiffCard";
import { MemoEditor } from "./MemoEditor";
import { MemoStructured } from "./MemoStructured";
import { MemoVersions } from "./MemoVersions";

const doc = (over: Partial<MemoDoc> = {}): MemoDoc => ({ ...emptyMemoDoc(), role: "Senior backend engineer", ...over });

function proposal(over: Partial<MemoProposal> = {}): MemoProposal {
  return {
    id: "11111111-2222-4333-8444-555555555555",
    baseVersion: 3,
    proposedDoc: doc({ compensation: "At least $180k base", dealBreakers: "No on-call rotations" }),
    rationale: "You skipped four jobs for pay and two for on-call.",
    status: "pending",
    source: "interactive",
    createdAt: "2026-11-20T10:00:00.000Z",
    ...over,
  };
}

let now = 0; // never reset: the last press is remembered across tests
const unavailable = (element: HTMLElement) => element.getAttribute("aria-disabled") === "true";

// The server actions revalidate their own page (#89), so nothing calls router.refresh(): a test waits for the
// action and then for the transition around it to end.
async function settled(action: { mock: { calls: unknown[] } }) {
  await waitFor(() => expect(action.mock.calls.length).toBeGreaterThan(0));
  await act(async () => {});
}

beforeEach(() => {
  // A press within 400ms of another on Approve or Decline is taken for a double tap (ArmedButton).
  vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  for (const fn of [actions.saveMemoAction, actions.resolveProposalAction, actions.restoreMemoAction]) {
    fn.mockReset().mockResolvedValue({ ok: true, version: 4 });
  }
  actions.refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("the diff card shows only changed sections with before and after", () => {
  render(<MemoDiffCard proposal={proposal()} current={doc({ compensation: "Market rate" })} onApprove={vi.fn()} onEdit={vi.fn()} onDecline={vi.fn()} />);
  const card = screen.getByRole("article", { name: "Proposed change to what you're looking for" });
  const sections = within(card).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  expect(sections).toEqual(["Compensation", "Deal-breakers"]);
  expect(card.textContent).toContain("Market rate");
  expect(card.textContent).toContain("At least $180k base");
  expect(card.textContent).toContain("No on-call rotations");
  expect(card.textContent).not.toContain("Role and seniority");
  expect(card.textContent).toContain("You skipped four jobs for pay and two for on-call.");
  for (const name of ["Approve", "Edit", "Decline"]) expect(within(card).getByRole("button", { name })).toBeTruthy();
});

test("a proposal against an older version can only be declined", () => {
  const onDecline = vi.fn();
  render(<MemoDiffCard proposal={proposal()} current={doc()} outdated onApprove={vi.fn()} onEdit={vi.fn()} onDecline={onDecline} />);
  expect(screen.getByText(/older version/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Decline" }));
  expect(onDecline).toHaveBeenCalled();
});

test("Approve and Decline on the page send the proposal's decision", async () => {
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [proposal()] }} versions={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(actions.resolveProposalAction).toHaveBeenCalledWith(proposal().id, "approve"));
  await waitFor(() => expect(unavailable(screen.getByRole("button", { name: "Decline" }))).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Decline" }));
  await waitFor(() => expect(actions.resolveProposalAction).toHaveBeenCalledWith(proposal().id, "decline"));
  // resolveProposalAction already revalidates /looking-for; no redundant client router.refresh().
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("Edit opens the proposed text in the editor and Approve then sends the edited doc", async () => {
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [proposal()] }} versions={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const comp = screen.getByLabelText("Compensation") as HTMLTextAreaElement;
  expect(comp.value).toBe("At least $180k base");
  fireEvent.change(comp, { target: { value: "At least $170k base" } });
  fireEvent.click(screen.getByRole("button", { name: "Approve with edits" }));
  await waitFor(() =>
    expect(actions.resolveProposalAction).toHaveBeenCalledWith(proposal().id, "approve", {
      ...proposal().proposedDoc,
      compensation: "At least $170k base",
    }),
  );
  expect(actions.saveMemoAction).not.toHaveBeenCalled();
});

test("saving the memo sends the edited doc; a refusal is shown and nothing refreshes", async () => {
  actions.saveMemoAction.mockResolvedValueOnce({ ok: false, message: "That memo is 12 characters too long." });
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [] }} versions={[]} />);
  expect(unavailable(screen.getByRole("button", { name: "Save" }))).toBe(true);
  fireEvent.change(screen.getByLabelText("Must-haves"), { target: { value: "Go or Rust" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(actions.saveMemoAction).toHaveBeenCalledWith(doc({ mustHaves: "Go or Rust" })));
  expect(await screen.findByText("That memo is 12 characters too long.")).toBeTruthy();
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("after a refresh brings a newer memo version, an untouched editor shows it", () => {
  const { rerender } = render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [] }} versions={[]} />);
  rerender(<MemoEditor memo={{ version: 4, doc: doc({ role: "Staff engineer" }), pending: [] }} versions={[]} />);
  expect((screen.getByLabelText(/Role and seniority/) as HTMLTextAreaElement).value).toBe("Staff engineer");
  expect(unavailable(screen.getByRole("button", { name: "Save" }))).toBe(true);
});

test("a newer memo version does not throw away the user's unsaved edits", () => {
  const { rerender } = render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [] }} versions={[]} />);
  fireEvent.change(screen.getByLabelText("Must-haves"), { target: { value: "Go or Rust" } });
  rerender(<MemoEditor memo={{ version: 4, doc: doc({ role: "Staff engineer" }), pending: [] }} versions={[]} />);
  expect((screen.getByLabelText("Must-haves") as HTMLTextAreaElement).value).toBe("Go or Rust");
});

test("a memo whose compiled text runs over the cap cannot be saved", () => {
  render(<MemoEditor memo={{ version: 1, doc: doc(), pending: [] }} versions={[]} />);
  for (const label of ["Must-haves", "Deal-breakers", "Anything else", "Companies and industries"]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: "x".repeat(1800) } });
  }
  expect(screen.getByText(/characters too long/)).toBeTruthy();
  expect(unavailable(screen.getByRole("button", { name: "Save" }))).toBe(true);
});

test("old instructions cut to fit are flagged before the first save", () => {
  render(<MemoEditor memo={{ version: 0, doc: doc(), pending: [], legacyTruncated: true, legacyLength: 2600 }} versions={[]} />);
  expect(screen.getByText(/2,600 characters/)).toBeTruthy();
});

test("proposal text containing <script> or a markdown link renders literally", () => {
  const hostile = "<script>alert(1)</script> see [this](https://evil.example)";
  const { container } = render(
    <MemoDiffCard
      proposal={proposal({ proposedDoc: doc({ other: hostile }), rationale: "**bold** <img src=x>" })}
      current={doc()}
      onApprove={vi.fn()}
      onEdit={vi.fn()}
      onDecline={vi.fn()}
    />,
  );
  expect(container.textContent).toContain(hostile);
  expect(container.textContent).toContain("**bold** <img src=x>");
  expect(container.querySelector("script, img, strong")).toBeNull();
  expect(container.querySelector("a")).toBeNull();
});

test("versions list who changed each version and offers Restore", () => {
  const versions: MemoVersion[] = [
    { version: 3, doc: doc(), changedBy: "restore", createdAt: "2026-11-21T00:00:00.000Z" },
    { version: 2, doc: doc(), changedBy: "proposal", createdAt: "2026-11-20T00:00:00.000Z" },
    { version: 1, doc: doc(), changedBy: "user", createdAt: "2026-11-19T00:00:00.000Z" },
  ];
  const onRestore = vi.fn();
  render(<MemoVersions versions={versions} currentVersion={3} pending={false} onRestore={onRestore} />);
  const items = within(screen.getByRole("list", { name: "Versions" })).getAllByRole("listitem");
  expect(items[0].textContent).toContain("Version 3");
  expect(items[0].textContent).toContain("Restored");
  expect(items[0].textContent).toContain("Current");
  expect(within(items[0]).queryByRole("button", { name: "Restore" })).toBeNull();
  expect(items[1].textContent).toContain("Agent proposal you approved");
  expect(items[2].textContent).toContain("You");
  fireEvent.click(within(items[2]).getByRole("button", { name: "Restore" }));
  expect(onRestore).toHaveBeenCalledWith(1);
});

test("Restore on the page calls the restore action", async () => {
  const versions: MemoVersion[] = [
    { version: 2, doc: doc(), changedBy: "user", createdAt: "2026-11-20T00:00:00.000Z" },
    { version: 1, doc: doc({ role: "Staff engineer" }), changedBy: "user", createdAt: "2026-11-19T00:00:00.000Z" },
  ];
  render(<MemoEditor memo={{ version: 2, doc: doc(), pending: [] }} versions={versions} />);
  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(actions.restoreMemoAction).toHaveBeenCalledWith(1));
});

test("locations and company exclusions are edited through their existing actions", () => {
  render(
    <MemoStructured
      locations={["Remote", "New York, NY"]}
      exclusions={{ industries: ["finance"], sizes: [], redFlagCategories: ["defense_military", "non_tech"], countries: [] }}
    />,
  );
  expect(screen.getByText("Remote; New York, NY")).toBeTruthy();
  expect(screen.getByText(/1 industry, 2 red-flag categories/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Edit locations and company filters" }).getAttribute("href")).toBe("/profile/job-preferences");
  // Companies left the primary nav (Task 1.23); until the phase 3 cutover moves
  // include/exclude into the memo, this is its standing entry point.
  expect(screen.getByRole("link", { name: "Manage companies" }).getAttribute("href")).toBe("/companies");
  // The memo's own actions never write those columns; the job-preferences page's
  // saveJobPreferences and saveCompanyFilters stay their only writers.
  const memoActions = readFileSync("app/actions/memo.ts", "utf8");
  expect(memoActions).not.toMatch(/preferred_locations|company_exclusions|profileSettings/);
});

test("the save result is announced in a status region with its wording unchanged", async () => {
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [] }} versions={[]} />);
  fireEvent.change(screen.getByLabelText("Must-haves"), { target: { value: "Go or Rust" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getAllByRole("status").some((r) => r.textContent === "Saved as version 4.")).toBe(true));
});

test("a failed save says so in an alert and keeps what was typed", async () => {
  actions.saveMemoAction.mockRejectedValue(new Error("nope"));
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [] }} versions={[]} />);
  fireEvent.change(screen.getByLabelText("Must-haves"), { target: { value: "Go or Rust" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((a) => a.textContent === "That change could not be saved. Try again.")).toBe(true));
  expect((screen.getByLabelText("Must-haves") as HTMLTextAreaElement).value).toBe("Go or Rust");
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("a double press on Save saves once", async () => {
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [] }} versions={[]} />);
  fireEvent.change(screen.getByLabelText("Must-haves"), { target: { value: "Go or Rust" } });
  const save = screen.getByRole("button", { name: "Save" });
  fireEvent.click(save);
  fireEvent.click(save);
  await settled(actions.saveMemoAction);
  expect(actions.saveMemoAction).toHaveBeenCalledTimes(1);
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("a double press on Approve resolves the proposal once", async () => {
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [proposal()] }} versions={[]} />);
  const approve = screen.getByRole("button", { name: "Approve" });
  fireEvent.click(approve);
  fireEvent.click(approve);
  await settled(actions.resolveProposalAction);
  expect(actions.resolveProposalAction).toHaveBeenCalledTimes(1);
  expect(actions.refresh).not.toHaveBeenCalled();
});

test("Cancel edit goes back to Save and puts focus on it, not on <body>", async () => {
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [proposal()] }} versions={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" })));
  expect((screen.getByLabelText(/Role and seniority/) as HTMLTextAreaElement).value).toBe("Senior backend engineer");
});

test("when a proposal is resolved its card goes and focus moves to the editor, not to <body>", async () => {
  const view = render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [proposal()] }} versions={[]} />);
  screen.getByRole("button", { name: "Approve" }).focus();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await settled(actions.resolveProposalAction);
  view.rerender(<MemoEditor memo={{ version: 4, doc: proposal().proposedDoc, pending: [] }} versions={[]} />);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/Role and seniority/)));
});

test("the proposal card, the editor and the versions are named regions of the page", () => {
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [proposal()] }} versions={[]} />);
  expect(screen.getByRole("region", { name: /Proposed changes/ })).toBeTruthy();
  expect(screen.getByRole("region", { name: /Your memo/ })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Versions" })).toBeTruthy();
});

test("Approve carries the main fill while a proposal can be approved, and Save does; otherwise Save does", () => {
  const variants = () => screen.getAllByRole("button").filter((b) => b.getAttribute("data-variant") === "primary").map((b) => b.textContent?.trim());
  const view = render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [proposal()] }} versions={[]} />);
  expect(variants()).toEqual(["Approve"]);
  view.unmount();
  const older = render(<MemoEditor memo={{ version: 4, doc: doc(), pending: [proposal()] }} versions={[]} />);
  expect(variants()).toEqual(["Save"]);
  older.unmount();
  render(<MemoEditor memo={{ version: 3, doc: doc(), pending: [] }} versions={[]} />);
  expect(variants()).toEqual(["Save"]);
});

test("MemoDiffCard is secondary by default (the agent's renderers) and only a page's emphasis makes Approve primary", () => {
  const props = { proposal: proposal(), current: doc(), onApprove: vi.fn(), onEdit: vi.fn(), onDecline: vi.fn() };
  const view = render(<MemoDiffCard {...props} />);
  expect(screen.getByRole("button", { name: "Approve" }).getAttribute("data-variant")).toBe("secondary");
  view.unmount();
  render(<MemoDiffCard {...props} emphasis="main" />);
  expect(screen.getByRole("button", { name: "Approve" }).getAttribute("data-variant")).toBe("primary");
});
