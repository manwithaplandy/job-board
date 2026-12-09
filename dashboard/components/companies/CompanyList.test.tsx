// @vitest-environment jsdom
// The companies browse list: cards with chips, the bucket tabs, the filters and the overrides.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CompanyBrowseRow, DiscoveryStateRow } from "@/lib/types";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { CompanyList } from "./CompanyList";

function company(id: number, over: Partial<CompanyBrowseRow> = {}): CompanyBrowseRow {
  return {
    id,
    name: `Company ${id}`,
    ats: "greenhouse",
    token: `token${id}`,
    industry: "software_internet",
    industry_subcategory: null,
    size: "51-200",
    hq_country: "US",
    red_flags: null,
    tech_tags: ["Go", "Postgres"],
    about: "Builds developer tools.",
    classified_at: "2026-11-01T00:00:00.000Z",
    override_verdict: null,
    ...over,
  };
}

const COUNTS = { all: 3, included: 1, excluded: 1 };
const STATE: DiscoveryStateRow = { halted_no_credits: false, resume_requested_at: null, backlog: 0 };

const override = vi.fn();
const refresh = vi.fn();

function renderList(companies: CompanyBrowseRow[], props: Partial<React.ComponentProps<typeof CompanyList>> = {}) {
  return render(
    <CompanyList
      companies={companies} counts={COUNTS} state={STATE} activeBucket="all" industry="" query=""
      override={override} refresh={refresh} canRefresh={false} {...props}
    />,
  );
}

let now = 0; // never reset: the last press is remembered across tests
beforeEach(() => {
  // A press within 400ms of another on Include or Exclude is taken for a double tap (ArmedButton).
  vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  override.mockReset().mockResolvedValue(undefined);
  refresh.mockReset().mockResolvedValue(undefined);
  router.replace.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("a card shows the name, the facts, the red flags and the tags as chips, and the ATS and token", () => {
  renderList([
    company(1, { red_flags: [{ category: "other", note: "Unpaid trial week" }] as CompanyBrowseRow["red_flags"], override_verdict: "include" }),
  ]);
  const card = screen.getByText("Company 1").closest("[data-company-card]") as HTMLElement;
  expect(within(card).getByText("Software & Internet")).toBeTruthy();
  expect(within(card).getByText("51-200")).toBeTruthy();
  expect(within(card).getByText("United States")).toBeTruthy();
  expect(within(card).getByText("Unpaid trial week")).toBeTruthy();
  expect(within(card).getByText("Included · you")).toBeTruthy();
  expect(within(card).getByText("Go")).toBeTruthy();
  expect(within(card).getByText("greenhouse · token1")).toBeTruthy();
  expect(within(card).getByText("Builds developer tools.")).toBeTruthy();
});

test("an unclassified company says so, and its unknown size and country print no chip", () => {
  renderList([company(2, { classified_at: null, size: "unknown", hq_country: "unknown", industry: null, tech_tags: null, about: null })]);
  const card = screen.getByText("Company 2").closest("[data-company-card]") as HTMLElement;
  expect(within(card).getByText("Not yet classified")).toBeTruthy();
  expect(within(card).queryByText("Unknown")).toBeNull();
});

test("Include and Exclude send the company id and the verdict, and show which is chosen without colour", async () => {
  renderList([company(1), company(2, { override_verdict: "exclude" })]);
  const first = screen.getByText("Company 1").closest("[data-company-card]") as HTMLElement;
  const second = screen.getByText("Company 2").closest("[data-company-card]") as HTMLElement;
  expect(within(first).getByRole("button", { name: "Include" }).getAttribute("aria-pressed")).toBe("false");
  expect(within(second).getByRole("button", { name: "Exclude" }).getAttribute("aria-pressed")).toBe("true");
  // The chosen verdict is also in words ("Excluded · you") and has a check mark.
  expect(within(second).getByText("Excluded · you")).toBeTruthy();
  expect(second.querySelector("button[aria-pressed='true'] svg")).not.toBeNull();
  fireEvent.click(within(first).getByRole("button", { name: "Include" }));
  await waitFor(() => expect(override).toHaveBeenCalledWith(1, "include"));
  await waitFor(() => expect(within(first).getByRole("button", { name: "Exclude" }).getAttribute("aria-disabled")).not.toBe("true"));
  fireEvent.click(within(first).getByRole("button", { name: "Exclude" }));
  await waitFor(() => expect(override).toHaveBeenCalledWith(1, "exclude"));
});

test("a double press on Include sends it once", async () => {
  renderList([company(1)]);
  const include = screen.getByRole("button", { name: "Include" });
  fireEvent.click(include);
  fireEvent.click(include);
  await waitFor(() => expect(override).toHaveBeenCalledTimes(1));
});

test("a failed override says so in an alert and changes nothing", async () => {
  override.mockRejectedValue(new Error("nope"));
  renderList([company(1)]);
  fireEvent.click(screen.getByRole("button", { name: "Include" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((a) => a.textContent === "That change could not be saved. Try again.")).toBe(true));
  expect(screen.getByRole("button", { name: "Include" }).getAttribute("aria-pressed")).toBe("false");
});

test("when an override takes the card out of the list, focus goes to the next card, not to <body>", async () => {
  const view = renderList([company(1), company(2)], { activeBucket: "included" });
  screen.getByText("Company 1").closest("[data-company-card]")!.querySelectorAll("button")[0].focus();
  fireEvent.click(within(screen.getByText("Company 1").closest("[data-company-card]") as HTMLElement).getByRole("button", { name: "Exclude" }));
  await waitFor(() => expect(override).toHaveBeenCalled());
  view.rerender(
    <CompanyList companies={[company(2)]} counts={COUNTS} state={STATE} activeBucket="included" industry="" query=""
      override={override} refresh={refresh} canRefresh={false} />,
  );
  await waitFor(() => expect(document.activeElement).toBe(screen.getByText("Company 2").closest("[data-company-card]")));
});

test("the bucket tabs are links that keep the filters, with the counts in their names", () => {
  renderList([company(1)], { industry: "software_internet", query: "acme", activeBucket: "included" });
  const nav = screen.getByRole("navigation", { name: "Company overrides" });
  expect(within(nav).getAllByRole("link")).toHaveLength(3);
  const included = within(nav).getByRole("link", { name: "Included 1" });
  expect(within(nav).getByRole("link", { name: "All 3" }).getAttribute("href")).toBe("?bucket=all&industry=software_internet&q=acme");
  expect(within(nav).getByRole("link", { name: "Excluded 1" })).toBeTruthy();
  expect(included.getAttribute("href")).toBe("?bucket=included&industry=software_internet&q=acme");
  expect(included.getAttribute("aria-current")).toBe("true");
});

test("choosing an industry replaces the URL with the industry and keeps the bucket and search", async () => {
  renderList([company(1)], { activeBucket: "excluded", query: "" });
  const control = screen.getByRole("combobox", { name: "Filter by industry" });
  fireEvent.click(control);
  const popup = await waitFor(() => document.getElementById(control.getAttribute("aria-controls")!)!);
  const row = await within(popup).findByRole("option", { name: "Fintech & Finance", hidden: true });
  fireEvent.mouseDown(row);
  fireEvent.click(row);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("?bucket=excluded&industry=fintech_finance", { scroll: false }));
});

test("typing in the search field navigates once typing stops, with the term trimmed", async () => {
  vi.useFakeTimers();
  try {
    renderList([company(1)]);
    fireEvent.change(screen.getByRole("textbox", { name: "Search by company name" }), { target: { value: " acme " } });
    expect(router.replace).not.toHaveBeenCalled();
    vi.advanceTimersByTime(350);
    expect(router.replace).toHaveBeenCalledWith("?bucket=all&q=acme", { scroll: false });
  } finally {
    vi.useRealTimers();
  }
});

test("no companies shows the empty state for the filters, and the count line says how many match", () => {
  const { unmount } = renderList([], { query: "zzz" });
  expect(screen.getByRole("heading", { name: "No companies match those filters." })).toBeTruthy();
  unmount();
  renderList([company(1), company(2)], { query: "co" });
  expect(screen.getByText("2 matches")).toBeTruthy();
});

test("the paused-classification banner is a status with a Refresh only for an admin", async () => {
  const halted = { halted_no_credits: true, resume_requested_at: null, backlog: 1200 };
  const { unmount } = renderList([company(1)], { state: halted });
  // The standing notice is content, not a live region (it would be read again at every change).
  const notice = screen.getByText(/Company classification paused — OpenRouter out of credits\. 1,200 companies awaiting classification\./);
  expect(notice.closest("[role=status],[role=alert],[aria-live]")).toBeNull();
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  unmount();
  renderList([company(1)], { state: halted, canRefresh: true });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
});

test("a failed admin Refresh shows an announced error in place and keeps the button", async () => {
  refresh.mockRejectedValue(new Error("nope"));
  renderList([company(1)], { state: { halted_no_credits: true, resume_requested_at: null, backlog: 0 }, canRefresh: true });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((a) => a.textContent === "Refresh failed. Try again.")).toBe(true));
  expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
});

test("the credit notice is a warning banner", () => {
  const { container } = renderList([company(1)], { state: { halted_no_credits: true, resume_requested_at: null, backlog: 0 } });
  expect(container.querySelector("[data-company-credit] .astryx-banner")?.getAttribute("data-status")).toBe("warning");
});

test("Include sent twice in quick succession (a double tap) is sent once", async () => {
  vi.spyOn(performance, "now").mockReturnValue((now += 1e6));
  renderList([company(1)]);
  fireEvent.click(screen.getByRole("button", { name: "Include" }));
  fireEvent.click(screen.getByRole("button", { name: "Include" }));
  await waitFor(() => expect(override).toHaveBeenCalledTimes(1));
});

test("the list's standing count is not a live region; what a search returns is", () => {
  renderList([company(1), company(2)]);
  expect(screen.getByText("2 companies").closest("[role=status],[role=alert],[aria-live]")).toBeNull();
  cleanup();
  renderList([company(1), company(2)], { query: "Company" });
  expect(screen.getByText("2 matches").closest("[role=status]")).not.toBeNull();
});
