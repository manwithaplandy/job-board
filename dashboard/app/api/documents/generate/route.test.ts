import { beforeEach, describe, expect, test, vi } from "vitest";

// POST /api/documents/generate: the shortlist card's generation, with no model in the
// loop. The session, the tombstone, the posting gate and startApplicationPrep are the
// boundaries; the route owns the input check, the order of the gates and the status map.
const m = vi.hoisted(() => ({
  getUserClaims: vi.fn(),
  isAccountDeleted: vi.fn(),
  postingRefusalForJob: vi.fn(),
  startApplicationPrep: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getUserClaims: m.getUserClaims }));
vi.mock("@/lib/tombstone", () => ({ isAccountDeleted: m.isAccountDeleted }));
vi.mock("@/lib/agent/actions/postingGate", () => ({ postingRefusalForJob: m.postingRefusalForJob }));
vi.mock("@/lib/applicationPrep", () => ({ startApplicationPrep: m.startApplicationPrep }));

import { POST, dynamic, maxDuration } from "@/app/api/documents/generate/route";
import { POSTING_CLOSED, POSTING_GONE } from "@/components/agent/native/liveStates";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const JOB = "lever:acme:7";
const GENERATION = { id: "gen-1", jobId: JOB, kind: "resume", status: "pending", error: null, createdAt: "x", updatedAt: "x", jobTitle: "Engineer", company: "Acme" };

const post = (body: unknown) =>
  POST(new Request("http://test/api/documents/generate", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  m.getUserClaims.mockResolvedValue({ id: USER, email: "pat@example.com" });
  m.isAccountDeleted.mockResolvedValue(false);
  m.postingRefusalForJob.mockResolvedValue(null);
  m.startApplicationPrep.mockResolvedValue({ status: "started", generationId: "gen-1", generation: GENERATION });
});

test("the background generation gets the full 300 seconds and the route is never cached", () => {
  expect(maxDuration).toBe(300);
  expect(dynamic).toBe("force-dynamic");
});

describe("who may ask, and for what", () => {
  test("no session → 401, and nothing is read", async () => {
    m.getUserClaims.mockResolvedValue(null);
    expect((await post({ jobId: JOB, document: "resume" })).status).toBe(401);
    expect(m.postingRefusalForJob).not.toHaveBeenCalled();
    expect(m.startApplicationPrep).not.toHaveBeenCalled();
  });

  test("an erased account's live token → 401, and nothing is started", async () => {
    m.isAccountDeleted.mockResolvedValue(true);
    expect((await post({ jobId: JOB, document: "resume" })).status).toBe(401);
    expect(m.startApplicationPrep).not.toHaveBeenCalled();
  });

  test.each([
    ["no body", "{not json"],
    ["no jobId", { document: "resume" }],
    ["a malformed jobId", { jobId: "not a job id", document: "resume" }],
    ["an over-long jobId", { jobId: `lever:acme:${"9".repeat(300)}`, document: "resume" }],
    ["no document", { jobId: JOB }],
    ["both documents at once", { jobId: JOB, document: "both" }],
    ["an unknown document", { jobId: JOB, document: "prefill" }],
  ])("%s → 400 before the posting gate or any charge", async (_label, body) => {
    expect((await post(body)).status).toBe(400);
    expect(m.postingRefusalForJob).not.toHaveBeenCalled();
    expect(m.startApplicationPrep).not.toHaveBeenCalled();
  });
});

describe("the posting gate runs before anything is reserved", () => {
  test("a job that is gone for this user (not reviewed, excluded or removed) → 404", async () => {
    m.postingRefusalForJob.mockResolvedValue(POSTING_GONE);
    const res = await post({ jobId: JOB, document: "resume" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: POSTING_GONE });
    expect(m.postingRefusalForJob).toHaveBeenCalledWith(USER, JOB, { applyOrPrep: true });
    expect(m.startApplicationPrep).not.toHaveBeenCalled();
  });

  test("a closed posting → 409", async () => {
    m.postingRefusalForJob.mockResolvedValue(POSTING_CLOSED);
    const res = await post({ jobId: JOB, document: "cover" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: POSTING_CLOSED });
    expect(m.startApplicationPrep).not.toHaveBeenCalled();
  });
});

describe("starting the generation", () => {
  test.each(["resume", "cover"] as const)("%s → documents mode for that one document, as the session user, 202 with the generation", async (document) => {
    const res = await post({ jobId: JOB, document });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ generation: GENERATION });
    expect(m.startApplicationPrep).toHaveBeenCalledWith(USER, "pat@example.com", JOB, { documents: { target: document } });
  });

  test("a user id in the body is ignored: the user is the session's", async () => {
    await post({ jobId: JOB, document: "resume", userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    expect(m.startApplicationPrep.mock.calls[0][0]).toBe(USER);
  });

  test("an identical generation already running → 202 with the running one", async () => {
    m.startApplicationPrep.mockResolvedValue({ status: "already_running", generationId: "gen-1", generation: GENERATION });
    const res = await post({ jobId: JOB, document: "resume" });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ generation: GENERATION });
  });

  test("the posting's details are not ready → 202 with the payload notice and no generation", async () => {
    const body = { payload: { status: "pending", id: "d1" }, message: "Job details are being prepared. Try again shortly." };
    m.startApplicationPrep.mockResolvedValue({ status: "pending_payload", body });
    const res = await post({ jobId: JOB, document: "resume" });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual(body);
  });

  test.each([
    [{ status: "no_resume" }, 422],
    [{ status: "unknown_job" }, 404],
    [{ status: "not_configured" }, 500],
    [{ status: "tracking_failed" }, 502],
    [{ status: "not_greenhouse" }, 502],
  ])("%o → %i with a fixed message", async (outcome, status) => {
    m.startApplicationPrep.mockResolvedValue(outcome);
    const res = await post({ jobId: JOB, document: "resume" });
    expect(res.status).toBe(status);
    const body = await res.json();
    expect(typeof body.error).toBe("string");
    expect(body.generation).toBeUndefined();
  });

  test("no plan → 402 with the gate's message and code", async () => {
    const gate = { ok: false, status: 402, code: "subscription_required", error: "Subscribe to generate résumés and cover letters." };
    m.startApplicationPrep.mockResolvedValue({ status: "no_plan", gate });
    const res = await post({ jobId: JOB, document: "resume" });
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: gate.error, code: "subscription_required" });
  });

  test("this month's allowance is used → 429 with the gate's message and code, and never the plan internals", async () => {
    const gate = { ok: false, status: 429, code: "allowance_exhausted", plan: "standard", kind: "cover", error: "Monthly cover letter allowance used (5/5 on Standard)." };
    m.startApplicationPrep.mockResolvedValue({ status: "allowance_exhausted", kind: "cover", gate });
    const res = await post({ jobId: JOB, document: "cover" });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: gate.error, code: "allowance_exhausted" });
  });
});
