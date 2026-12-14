// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RolefitBoard, jobDetailPath, type RolefitBoardProps } from "./RolefitBoard";
import { DEFAULT_FILTERS } from "@/lib/rolefit/filter";
import type { JobRow } from "@/lib/types";

// The public board: open roles with client-side filters and one posting beside the list.
// It is what a signed-out visitor sees, so it offers nothing that needs an account.

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push, replace: vi.fn() }),
}));

// A public row: the anonymous query joins no review, so every review field is empty.
const job: JobRow = {
  id: "job-1",
  title: "Staff Engineer",
  location: "Phoenix, AZ",
  location_canonicals: null,
  remote: true,
  first_seen_at: "2026-07-01T00:00:00.000Z",
  closed_at: null,
  company_name: "Acme",
  ats: "greenhouse",
  human_override: false,
  verdict: null,
  role_category: null,
  seniority: null,
  work_arrangement: null,
  pay_min: null,
  pay_max: null,
  pay_currency: null,
  pay_period: null,
  headcount: null,
  skills_score: null,
  experience_score: null,
  comp_score: null,
  fit_score: null,
  skill_gaps: [],
};

// A posting that discloses its pay (the list payload carries it for any viewer).
const paid: JobRow = { ...job, pay_min: 150000, pay_max: 200000, pay_currency: "USD", pay_period: "year" };

const baseProps: RolefitBoardProps = {
  jobs: [job],
  nowIso: "2026-07-04T00:00:00.000Z",
  initialFilters: DEFAULT_FILTERS,
};

// The board reads window.matchMedia through useSyncExternalStore; jsdom has none.
function stubMatchMedia(matches = false) {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

// Route the board's fetches: the saved-filters read answers with nothing saved, and the
// job detail read answers with `detail`.
function mockFetch(detail: { ok?: boolean; body?: Record<string, unknown> } = {}) {
  const calls: string[] = [];
  global.fetch = vi.fn(async (url: unknown) => {
    const u = String(url);
    calls.push(u);
    if (u.startsWith("/api/jobs/")) {
      const ok = detail.ok ?? true;
      return { ok, status: ok ? 200 : 500, json: async () => detail.body ?? {} };
    }
    return { ok: true, status: 200, json: async () => null };
  }) as unknown as typeof fetch;
  return calls;
}

// The count is drawn twice (the strip's, and the phone summary's, one of them hidden by CSS).
const roleCounts = () => screen.getAllByRole("status", { hidden: true }).map((node) => node.textContent).filter((text) => text?.endsWith(" roles"));

beforeEach(() => {
  push.mockClear();
  stubMatchMedia();
  // A narrow viewport scrolls the window to the top on a selection change; jsdom does not
  // implement window.scrollTo and logs to stderr when it is called.
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  // Deep-link the fixture job so the detail pane mounts.
  window.history.replaceState({}, "", "/?job=job-1");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("the public board", () => {
  test("the job board has a top-level heading before a job is selected", () => {
    window.history.replaceState({}, "", "/");
    mockFetch();
    render(<RolefitBoard {...baseProps} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Job board");
  });

  test("a stale job link leaves the phone list usable without requesting unavailable details", () => {
    stubMatchMedia(true);
    window.history.replaceState({}, "", "/board?job=gone&older=1#results");
    const calls = mockFetch();
    render(<RolefitBoard {...baseProps} />);
    expect(document.querySelector("[data-board-mode=list]")).toBeTruthy();
    expect(screen.getByText("Staff Engineer")).toBeTruthy();
    expect(screen.queryByText("Select a role")).toBeNull();
    expect(calls.some((path) => path.startsWith("/api/jobs/"))).toBe(false);
    expect(location.pathname + location.search + location.hash).toBe("/board?older=1#results");
  });

  test("the older-live switch returns to the list on the first page", async () => {
    stubMatchMedia(true);
    window.history.replaceState({}, "", "/board?job=job-1&page=2");
    mockFetch();
    render(<RolefitBoard {...baseProps} />);
    expect(await screen.findByRole("heading", { name: "Staff Engineer", level: 1 })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include older live jobs" }));
    expect(push).toHaveBeenCalledWith("/board?older=1");
    expect(document.querySelector("[data-board-mode=list]")).toBeTruthy();
  });

  test("a deep-linked role opens with its description and apply link from the detail read", async () => {
    const calls = mockFetch({ body: { description: "Build the platform.", url: "https://boards.greenhouse.io/acme/jobs/1" } });
    render(<RolefitBoard {...baseProps} />);
    expect(await screen.findByRole("heading", { name: "Staff Engineer", level: 1 })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: /Show full job description/ }));
    expect(screen.getByText("Build the platform.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Apply/ }).getAttribute("href")).toBe("https://boards.greenhouse.io/acme/jobs/1");
    expect(calls.filter((u) => u === "/api/jobs/job-1")).toHaveLength(1);
  });

  // Task M fix round 1, D3: a Workday id is `workday:{token}:{path}`, and the path holds slashes (and can hold
  // percent-encoded characters). Put into the request path as it is, it named another route: a 404, and every
  // Workday posting on the public board said "Couldn't load full job details".
  for (const id of [
    "workday:acme:/job/San-Francisco/Senior-Engineer_R-123",
    "workday:acme:/en-US/careers/job/London/Staff%20Engineer%2FPlatform_R-9",
    "greenhouse:acme:123",
  ]) {
    test(`the detail read of ${id} is one path segment that decodes to the id`, async () => {
      const calls = mockFetch({ body: { description: "Build the platform." } });
      window.history.replaceState({}, "", `/?job=${encodeURIComponent(id)}`);
      render(<RolefitBoard {...baseProps} jobs={[{ ...job, id }]} />);
      await screen.findByRole("heading", { name: "Staff Engineer", level: 1 });
      const [request] = calls.filter((u) => u.startsWith("/api/jobs/"));
      const segments = new URL(request, "http://board.test").pathname.split("/");
      expect(segments.slice(0, 3)).toEqual(["", "api", "jobs"]);
      expect(segments, request).toHaveLength(4);
      expect(decodeURIComponent(segments[3])).toBe(id);
      expect(request).not.toMatch(/[?#]/);
    });
  }

  test("jobDetailPath: every character with a meaning in a URL is escaped, and the id comes back whole", () => {
    for (const id of ["workday:a:/job/x/y_R-1", "a:b:c%2Fd", "a:b:c?d=e#f", "a:b:100%", "a:b:c d", "a:b:..", "a:b:/"]) {
      const path = jobDetailPath(id);
      expect(path.startsWith("/api/jobs/")).toBe(true);
      const segment = path.slice("/api/jobs/".length);
      expect(segment, id).not.toMatch(/[/?#: ]/);
      expect(decodeURIComponent(segment)).toBe(id);
      expect(new URL(path, "http://board.test").pathname.split("/")).toHaveLength(4);
    }
  });

  test("a failed detail read says so and Retry reads it again", async () => {
    const calls = mockFetch({ ok: false });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<RolefitBoard {...baseProps} />);
    expect(await screen.findByText("Couldn’t load full job details")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Couldn’t load full job details")).toBeTruthy();
    expect(calls.filter((u) => u === "/api/jobs/job-1")).toHaveLength(2);
    logged.mockRestore();
  });

  test("it offers sign in and sign up, and nothing that needs an account", async () => {
    mockFetch();
    render(<RolefitBoard {...baseProps} />);
    await screen.findByRole("heading", { name: "Staff Engineer", level: 1 });
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup");
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    for (const name of [/Reject/, /Mark as applied/, /History/, /Prefill application/, /Résumé/, /Set up profile/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("radiogroup", { name: "Job status view" })).toBeNull();
  });

  test("the visitor's saved filters arrive from the cookie API after mount", async () => {
    const lowPay: JobRow = { ...paid, id: "job-2", title: "Junior Engineer", pay_min: 60000, pay_max: 80000 };
    global.fetch = vi.fn(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => (String(url) === "/api/board-filters" ? { ...DEFAULT_FILTERS, payMin: 100 } : {}),
    })) as unknown as typeof fetch;
    render(<RolefitBoard {...baseProps} jobs={[paid, lowPay]} />);
    expect(await screen.findByRole("button", { name: /Pay.*\$100k\+/ })).toBeTruthy();
    // The list filters on a deferred pay value, so the count can trail the chip by a render.
    await waitFor(() => expect(roleCounts()).toContain("1 of 2 roles"));
  });
});

describe("pay range filter wiring", () => {
  const lowPay: JobRow = { ...paid, id: "job-2", title: "Junior Engineer", pay_min: 60000, pay_max: 80000 };

  test("a range hides out-of-range jobs and labels the Pay pill", () => {
    mockFetch();
    render(
      <RolefitBoard
        {...baseProps}
        jobs={[paid, lowPay]}
        initialFilters={{ ...DEFAULT_FILTERS, payMin: 100, payMax: null }}
      />,
    );
    // Load-bearing: the FilterBar result-count is layout-independent (unlike the virtualized
    // JobList, which renders no card rows in jsdom, and the deep-linked detail pane). It
    // reads `visibleCount of totalInView roles` where visibleCount is the count AFTER the pay
    // filter — so "1 of 2" proves the payMin:100 filter actually dropped the 60–80k job.
    expect(roleCounts()).toContain("1 of 2 roles");
    expect(roleCounts()).not.toContain("2 of 2 roles");
    // Pay trigger reflects the active lower bound.
    expect(screen.getByRole("button", { name: /Pay.*\$100k\+/ })).toBeTruthy();
  });
});

describe("discovery", () => {
  const expired: JobRow = {
    ...job,
    lifecycle: {
      feedEnabled: true, sourceEnabled: true, sourceAvailability: "open",
      discoveryAnchorAt: "2026-06-01T00:00:00.000Z", discoveryExpiresAt: "2026-07-01T00:00:00.000Z", payloadAvailability: "retired",
    },
  };

  test("hides expired rows until the older-live opt-in, and labels availability separately", async () => {
    stubMatchMedia(true);
    window.history.replaceState({}, "", "/");
    mockFetch();
    render(<RolefitBoard {...baseProps} jobs={[expired]} />);
    expect(screen.queryByText("Staff Engineer")).toBeNull();
    expect(screen.getByText("No open roles right now")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include older live jobs" }));
    expect(await screen.findByText("Staff Engineer")).toBeTruthy();
    expect(screen.getByText("Discovery expired")).toBeTruthy();
    expect(screen.getByText("Source open")).toBeTruthy();
    expect(push).toHaveBeenCalledWith("/?older=1");
  });

  test("shows the total and pages through it with the older-live choice kept", () => {
    stubMatchMedia(true);
    window.history.replaceState({}, "", "/");
    mockFetch();
    render(<RolefitBoard {...baseProps} discoveryTotal={1200} discoveryPage={1} initialFilters={{ ...DEFAULT_FILTERS, includeOlderLive: true }} />);
    expect(screen.getByText(/1200 discovery jobs · Page 2/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Previous page" }).getAttribute("href")).toBe("?older=1&page=0");
    expect(screen.getByRole("link", { name: "Previous page" }).getAttribute("rel")).toBe("nofollow");
    expect(screen.getByRole("link", { name: "Next page" }).getAttribute("href")).toBe("?older=1&page=2");
    expect(screen.getByRole("link", { name: "Next page" }).getAttribute("rel")).toBe("nofollow");
  });

  test("untouched visits never fire a pagehide sendBeacon after filter hydration", async () => {
    const sendBeacon = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true });
    global.fetch = vi.fn(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => (String(url) === "/api/board-filters" ? { ...DEFAULT_FILTERS } : {}),
    })) as unknown as typeof fetch;
    render(<RolefitBoard {...baseProps} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/board-filters", expect.anything()));
    window.dispatchEvent(new Event("pagehide"));
    expect(sendBeacon).not.toHaveBeenCalled();
  });
});

// Task M fix round 1, B8. A selection made with the board's own keys (j, k, the arrows) while nothing holds focus
// takes focus to the detail pane once it has committed, as main does, so the next Tab starts in the role just
// opened. Anything else that changes the selection (a deep link read on load, a press on a card) keeps the branch's
// rule: focus is returned only when the control that held it has gone.
describe("Task M fix round 1, B8: a selection made from the keyboard, with nothing focused, focuses the detail pane", () => {
  const second: JobRow = { ...job, id: "job-2", title: "Platform Engineer", company_name: "Globex" };
  const pane = () => document.querySelector<HTMLElement>(".board-detail-pane");
  const key = (k: string) => fireEvent.keyDown(document.body, { key: k });
  const shownTitle = () => screen.queryByRole("heading", { level: 1 })?.textContent ?? null;

  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    mockFetch();
  });

  test("j with nothing focused selects the first role and focuses the detail pane; k and the arrows do the same", async () => {
    render(<RolefitBoard {...baseProps} jobs={[job, second]} />);
    expect(document.activeElement).toBe(document.body);
    key("j");
    await waitFor(() => expect(shownTitle()).toBe("Staff Engineer"));
    expect(document.activeElement, "after j").toBe(pane());
    // Focus back to nowhere (a click on empty page), then each of the other three keys.
    for (const [k, title] of [["ArrowDown", "Platform Engineer"], ["k", "Staff Engineer"], ["j", "Platform Engineer"], ["ArrowUp", "Staff Engineer"]] as const) {
      pane()!.blur();
      expect(document.activeElement).toBe(document.body);
      key(k);
      await waitFor(() => expect(shownTitle()).toBe(title));
      expect(document.activeElement, `after ${k}`).toBe(pane());
    }
  });

  test("a control that holds focus keeps it when j changes the selection", async () => {
    render(<RolefitBoard {...baseProps} jobs={[job, second]} />);
    const held = screen.getByRole("link", { name: "Sign up" });
    held.focus();
    fireEvent.keyDown(held, { key: "j" });
    await waitFor(() => expect(shownTitle()).toBe("Staff Engineer"));
    expect(document.activeElement).toBe(held);
  });

  test("a selection that did not come from a key leaves focus where it was: a deep link read on load does not focus the pane", async () => {
    window.history.replaceState({}, "", "/?job=job-1");
    render(<RolefitBoard {...baseProps} jobs={[job, second]} />);
    await waitFor(() => expect(shownTitle()).toBe("Staff Engineer"));
    expect(document.activeElement).toBe(document.body);
  });

  test("a key that changes nothing (j on the last role) does not arm the next change: a press on a card then leaves focus where the press put it", async () => {
    // jsdom lays nothing out, so the virtual list draws no row: give its scroller a height.
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(800);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(400);
    window.history.replaceState({}, "", "/?job=job-2");
    render(<RolefitBoard {...baseProps} jobs={[job, second]} />);
    await waitFor(() => expect(shownTitle()).toBe("Platform Engineer"));
    key("j");
    expect(document.activeElement, "j on the last role moves nothing").toBe(document.body);
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-job-card] input[type="checkbox"]');
      expect(found).not.toBeNull();
      return found!;
    });
    // A press that does not focus the card (fireEvent moves no focus): the selection changes with focus on <body>.
    fireEvent.click(card);
    await waitFor(() => expect(shownTitle()).toBe("Staff Engineer"));
    expect(document.activeElement, "a selection by a press does not focus the pane").toBe(document.body);
  });

  test("Escape with nothing focused clears the selection and, as on main, leaves focus on the pane that stays", async () => {
    window.history.replaceState({}, "", "/?job=job-1");
    render(<RolefitBoard {...baseProps} jobs={[job, second]} />);
    await waitFor(() => expect(shownTitle()).toBe("Staff Engineer"));
    key("Escape");
    await waitFor(() => expect(shownTitle()).not.toBe("Staff Engineer"));
    expect(document.activeElement).toBe(pane());
  });
});
