import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const auth = vi.hoisted(() => ({ getUserClaims: vi.fn() }));
vi.mock("@/lib/auth", () => auth);

const subs = vi.hoisted(() => ({ getViewerPlan: vi.fn() }));
vi.mock("@/lib/subscriptions", () => subs);

const rr = vi.hoisted(() => ({
  enqueueReviewRequest: vi.fn(),
  resumeMatching: vi.fn(),
  getMatchingPaused: vi.fn(),
  getLatestReviewRequest: vi.fn(),
  remainingDailyBudget: vi.fn(),
  reviewsChargedToday: vi.fn(),
}));
vi.mock("@/lib/reviewRequests", () => rr);

const route = await import("@/app/api/review/request/route");
const { GET } = route;

beforeEach(() => {
  auth.getUserClaims.mockReset();
  subs.getViewerPlan.mockReset();
  rr.enqueueReviewRequest.mockReset();
  rr.resumeMatching.mockReset();
  rr.getMatchingPaused.mockReset().mockResolvedValue(false);
  rr.getLatestReviewRequest.mockReset();
  rr.remainingDailyBudget.mockReset();
  rr.reviewsChargedToday.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/review/request", () => {
  test("401 for anon", async () => {
    auth.getUserClaims.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test("authed GET returns status/remaining/plan/reviewedToday with no-store", async () => {
    auth.getUserClaims.mockResolvedValue({ id: "u1", email: "u1@x.com" });
    subs.getViewerPlan.mockResolvedValue("standard");
    rr.getLatestReviewRequest.mockResolvedValue({ status: "running" });
    rr.remainingDailyBudget.mockResolvedValue(7);
    rr.reviewsChargedToday.mockResolvedValue(3);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body).toEqual({ status: "running", remaining: 7, plan: "standard", reviewedToday: 3, matchingPaused: false });
  });

  test("null latest request → status null, progress figure still present", async () => {
    auth.getUserClaims.mockResolvedValue({ id: "u1", email: null });
    subs.getViewerPlan.mockResolvedValue(null);
    rr.getLatestReviewRequest.mockResolvedValue(null);
    rr.remainingDailyBudget.mockResolvedValue(0);
    rr.reviewsChargedToday.mockResolvedValue(0);

    const res = await GET();
    const body = await res.json();
    expect(body.status).toBeNull();
    expect(body.reviewedToday).toBe(0);
  });

  test("reports paused without resuming or enqueueing anything", async () => {
    auth.getUserClaims.mockResolvedValue({ id: "u1", email: null });
    rr.getMatchingPaused.mockResolvedValue(true);
    const res = await GET();
    expect((await res.json()).matchingPaused).toBe(true);
    expect(rr.resumeMatching).not.toHaveBeenCalled();
    expect(rr.enqueueReviewRequest).not.toHaveBeenCalled();
  });
});

test("the route only reads: a review is requested through the agent's tool, not by POST here", () => {
  expect(Object.keys(route).filter((name) => name === name.toUpperCase())).toEqual(["GET"]);
});
