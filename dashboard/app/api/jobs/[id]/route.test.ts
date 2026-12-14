vi.mock("@/lib/db", () => ({withUserMutation: async (_u: string, fn: (tx: unknown) => Promise<unknown>) => fn({})}));
vi.mock("@/lib/jobLifecycle", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/jobLifecycle")>(),
  requestJobPayload: vi.fn(async () => ({status:"legacy",id:null})),
  consumeJobVersion: vi.fn(async () => {}),
}));
import { beforeEach, describe, expect, test, vi } from "vitest";

// The DB read is the only boundary; the JOB_ID_RE gate runs for real so we actually test
// the injection/abuse shield. The SaaS cutover made this route VIEWER-SCOPED: it resolves
// getUserId() and passes it into getJobReviewDetail(id, viewerId), and flips Cache-Control
// from a shared-CDN `public` cache to `private, no-store` (a tenant-leak guard).
const mocks = vi.hoisted(() => ({
  getJobReviewDetail: vi.fn(), getJobQuestion: vi.fn(), getUserId: vi.fn(),
}));
vi.mock("@/lib/queries", () => ({
  getJobReviewDetail: mocks.getJobReviewDetail, getJobQuestion: mocks.getJobQuestion,
}));
vi.mock("@/lib/auth", () => ({ getUserId: mocks.getUserId }));

import { GET } from "@/app/api/jobs/[id]/route";

const VIEWER = "11111111-1111-1111-1111-111111111111";

function call(id: string) {
  return GET(new Request(`http://localhost/api/jobs/${id}`), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getJobReviewDetail.mockResolvedValue(null);
  mocks.getJobQuestion.mockResolvedValue(null);
  mocks.getUserId.mockResolvedValue(VIEWER);
});

describe("GET /api/jobs/[id] — id validation gate", () => {
  const bad = [
    "abc", "1; DROP TABLE jobs", "", "café:x:y", "green house:a:b", "a:b",
    // A Workday token is three parts (tenant:datacenter:site); a token of two or of four is no id.
    "workday:northwind:wd12:/job/Austin/Engineer_JR1", "workday:northwind:wd12:Careers:Extra:/job/Austin/Engineer_JR1",
    "workday:northwind:wd12:Careers:/job/Austin/Senior Engineer_JR1",
  ];
  for (const id of bad) {
    test(`malformed id ${JSON.stringify(id)} → 404, no DB hit, no auth`, async () => {
      const res = await call(id);
      expect(res.status).toBe(404);
      // The gate short-circuits BEFORE the DB (and before auth) — a regression that
      // queried first would expose the DB to arbitrary ids.
      expect(mocks.getJobReviewDetail).not.toHaveBeenCalled();
      expect(mocks.getJobQuestion).not.toHaveBeenCalled();
      expect(mocks.getUserId).not.toHaveBeenCalled();
    });
  }

  test("valid id reaches the DB scoped to the VIEWER's id", async () => {
    await call("greenhouse:acme:123");
    // Tenant scoping is the load-bearing new contract: the viewer id must reach the query.
    expect(mocks.getJobReviewDetail).toHaveBeenCalledWith("greenhouse:acme:123", VIEWER);
    // Questions moved onto this lazy route (off the eager board load): keyed by (viewer, id).
    expect(mocks.getJobQuestion).toHaveBeenCalledWith(VIEWER, "greenhouse:acme:123");
  });

  test("workday path-style id (slashes/percent) is accepted and viewer-scoped", async () => {
    const id = "workday:acme:/job/San-Francisco/Engineer_R-123";
    const res = await call(id);
    expect(res.status).toBe(200);
    expect(mocks.getJobReviewDetail).toHaveBeenCalledWith(id, VIEWER);
  });

  // Task M fix round 2, C1: the ids the Workday adapter writes have five parts (its token is tenant:datacenter:site),
  // and the gate allowed three, so every Workday posting's detail was a 404 from here.
  test.each([
    "workday:northwind:wd12:Careers:/job/Austin-TX/Senior-Platform-Engineer_JR002767",
    "workday:northwind:wd103:External_Career_Site:/job/Remote---United-States/Staff-Engineer_R-0045812-1",
    "workday:contoso:wd3:Contoso:/job/Montréal-Québec/Développeur-Logiciel_JR-77",
  ])("a Workday id with its three-part token reaches the DB, whole and viewer-scoped: %s", async (id) => {
    const res = await call(id);
    expect(res.status).toBe(200);
    expect(mocks.getJobReviewDetail).toHaveBeenCalledWith(id, VIEWER);
    expect(mocks.getJobQuestion).toHaveBeenCalledWith(VIEWER, id);
  });
});

describe("GET /api/jobs/[id] — anti-error contract survives multi-tenancy", () => {
  test("anonymous visitor → viewerId=null passed through, still 200 with the full EMPTY shape", async () => {
    mocks.getUserId.mockResolvedValue(null);
    mocks.getJobReviewDetail.mockResolvedValue(null);
    const res = await call("greenhouse:acme:123");
    expect(res.status).toBe(200);
    expect(mocks.getJobReviewDetail).toHaveBeenCalledWith("greenhouse:acme:123", null);
    // Questions are authed-only (the panel they feed is authed): an anon viewer never hits
    // the questions query — it stays null, exactly as the old eager board passed {} for anon.
    expect(mocks.getJobQuestion).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body).toEqual({
      reasoning: null, about: null, red_flags: null, benefits: null, requirements: null,
      description: null, url: null, experience_match: null, industry: null,
      industry_subcategory: null, confidence: null, note: null, corrected: false,
      questions: null,
    });
  });

  test("detail present → passthrough body carries the fetched questions", async () => {
    const detail = { reasoning: "great fit", about: "acme", corrected: true, url: "https://x" };
    const questions = { questions: [{ label: "Cover letter?", required: false, fields: [] }] };
    mocks.getJobReviewDetail.mockResolvedValue(detail);
    mocks.getJobQuestion.mockResolvedValue(questions);
    const res = await call("greenhouse:acme:123");
    expect(await res.json()).toEqual({ ...detail, questions });
  });

  test("no question schema for the job → questions null alongside the detail", async () => {
    const detail = { reasoning: "great fit", url: "https://x" };
    mocks.getJobReviewDetail.mockResolvedValue(detail);
    mocks.getJobQuestion.mockResolvedValue(null);
    const res = await call("greenhouse:acme:123");
    expect(await res.json()).toEqual({ ...detail, questions: null });
  });

  test("viewer-scoped body is never CDN-cacheable (private, no-store — tenant-leak guard)", async () => {
    const res = await call("greenhouse:acme:123");
    // A `public` s-maxage cache would let a shared CDN serve one tenant's review to
    // another. The header MUST stay private + uncached.
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
});

test("saved review JD remains authoritative while current public detail is separate", async () => {
  const { requestJobPayload } = await import("@/lib/jobLifecycle");
  vi.mocked(requestJobPayload).mockResolvedValueOnce({status:"ready", id:"d", kind:"description", versionId:"v", description:"Current JD", questions:null});
  mocks.getJobReviewDetail.mockResolvedValue({description:"Saved private JD", reasoning:"Saved reasoning"});
  const body = await (await call("greenhouse:acme:123")).json();
  expect(body.description).toBe("Saved private JD");
  expect(body.currentDescription).toBe("Current JD");
  expect(body.reasoning).toBe("Saved reasoning");
});

test('closed source exposes retained history without enqueueing current hydration',async()=>{
  const {requestJobPayload}=await import('@/lib/jobLifecycle');
  const lifecycle={feedEnabled:true,sourceEnabled:true,sourceAvailability:'closed',discoveryAnchorAt:'2026-09-01T00:00:00Z',discoveryExpiresAt:'2026-10-01T00:00:00Z',payloadAvailability:'retired'};
  mocks.getJobReviewDetail.mockResolvedValue({description:'Saved JD',descriptionIsSaved:true,lifecycle});
  const body=await (await call('greenhouse:acme:123')).json();
  expect(body.description).toBe('Saved JD');
  expect(body.lifecycle.sourceAvailability).toBe('closed');
  expect(body.payload.status).toBe('deferred');
  expect(requestJobPayload).not.toHaveBeenCalled();
});
