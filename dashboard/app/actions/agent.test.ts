// The agent page's thread actions. withUserSql is stubbed (the next query returns
// db.rows); lib/agent/threads.ts is real, so an UPDATE that touches no row is refused.
import { beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as unknown[],
  requireUserId: vi.fn(),
  getUserClaims: vi.fn(),
  assertNotDeleted: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireUserId: m.requireUserId, getUserClaims: m.getUserClaims }));
vi.mock("@/lib/tombstone", () => ({ assertNotDeleted: m.assertNotDeleted }));
vi.mock("next/cache", async (orig) => ({ ...(await orig<typeof import("next/cache")>()), revalidatePath: m.revalidatePath }));
vi.mock("@/lib/db", () => ({
  withUserSql: vi.fn(async (_userId: string, fn: (tx: unknown) => Promise<unknown>) => fn(() => Promise.resolve(m.rows))),
}));
const gates = vi.hoisted(() => ({ plan: { tier: "pro" } as unknown, variant3: true }));
vi.mock("@/lib/subscriptions", () => ({ getViewerPlan: vi.fn(async () => gates.plan) }));
vi.mock("@/lib/appSettings", () => ({
  loadAppSettings: vi.fn(async () => ({ agentEnabled: true, agentVariant3Enabled: gates.variant3 })),
}));
const variants = vi.hoisted(() => ({
  getThread: vi.fn(),
  setThreadVariant: vi.fn(),
  createThread: vi.fn(),
  getDefaultVariant: vi.fn(),
  setDefaultVariant: vi.fn(),
}));
vi.mock("@/lib/agent/threads", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/threads")>()),
  getThread: variants.getThread,
  setThreadVariant: variants.setThreadVariant,
  createThread: variants.createThread,
}));
vi.mock("@/lib/agent/settings", () => ({
  getDefaultVariant: variants.getDefaultVariant,
  setDefaultVariant: variants.setDefaultVariant,
}));
const undo = vi.hoisted(() => ({ undoAction: vi.fn() }));
vi.mock("@/lib/agent/actions/audit", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/actions/audit")>()),
  undoAction: undo.undoAction,
}));
const intents = vi.hoisted(() => ({ executeIntent: vi.fn(), confirmIntent: vi.fn() }));
vi.mock("@/lib/agent/actions/handlers", () => intents);
const host = vi.hoisted(() => ({ loadHostSurface: vi.fn(), describePendingApproval: vi.fn() }));
vi.mock("@/lib/agent/surfaces/host", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/surfaces/host")>()),
  loadHostSurface: host.loadHostSurface,
}));
const ws = vi.hoisted(() => ({ loadThreadWorkspace: vi.fn(), getMemo: vi.fn() }));
vi.mock("@/lib/agent/workspace/host", () => ({ loadThreadWorkspace: ws.loadThreadWorkspace }));
vi.mock("@/lib/workspaces/memo", () => ({ getMemo: ws.getMemo }));
const resume = vi.hoisted(() => ({ readLiveDocumentForThread: vi.fn(), setResumeFromText: vi.fn() }));
vi.mock("@/lib/agent/workspace/liveDocumentStore", () => ({ readLiveDocumentForThread: resume.readLiveDocumentForThread }));
vi.mock("@/lib/workspaces/resumeVersions", async (orig) => ({
  ...(await orig<typeof import("@/lib/workspaces/resumeVersions")>()),
  setResumeFromText: resume.setResumeFromText,
}));
vi.mock("@/lib/agent/actions/approvalCard", () => ({ describePendingApproval: host.describePendingApproval }));
const store = vi.hoisted(() => ({ getSurface: vi.fn(), markSurfaceFailed: vi.fn(), describeIntent: vi.fn() }));
// ownsVariant3Surface (PR 6, moved to store.ts from this module) is the store's own rule,
// restated over the stubbed getSurface; store.test.ts tests the real one.
vi.mock("@/lib/agent/surfaces/store", () => ({
  getSurface: store.getSurface,
  markSurfaceFailed: store.markSurfaceFailed,
  ownsVariant3Surface: async (userId: string, surfaceId: string, threadId: string | null) => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(surfaceId) || (threadId !== null && !uuid.test(threadId))) return false;
    const surface: { variant: number; threadId: string } | null = await store.getSurface(userId, surfaceId);
    return surface !== null && surface.variant === 3 && (threadId === null || surface.threadId === threadId);
  },
}));
vi.mock("@/lib/agent/actions/describe", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/actions/describe")>()),
  describeIntent: store.describeIntent,
}));

import {
  confirmIntentAction,
  describeApprovalAction,
  describeFrameIntentAction,
  executeIntentAction,
  loadWorkspaceAction,
  newThread,
  renameThreadAction,
  reportSurfaceFailure,
  saveLiveDocumentAction,
  saveLiveDocumentAsProfileResumeAction,
  setDefaultVariantAction,
  setThreadVariantAction,
  undoAgentAction,
} from "@/app/actions/agent";

import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import { gatheredFixture } from "@/lib/agent/surfaces/v1/testFixtures";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const THREAD = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  m.rows = [];
  m.requireUserId.mockResolvedValue(USER);
  m.getUserClaims.mockResolvedValue({ id: USER, email: "a@example.com" });
  m.assertNotDeleted.mockResolvedValue(undefined);
  gates.plan = { tier: "pro" };
  gates.variant3 = true;
});

describe("replacing the profile résumé from the workspace", () => {
  const surfaceId = "33333333-3333-4333-8333-333333333331";
  const current = { documentId: "staff-resume", docRev: 2, docKind: "resume", content: "Reviewed text" };

  test("rejects the same slug and revision if the stored surface has been replaced", async () => {
    variants.getThread.mockResolvedValueOnce({ id: THREAD });
    resume.setResumeFromText.mockResolvedValue({ changed: true });
    resume.readLiveDocumentForThread.mockResolvedValueOnce({
      ok: true, surfaceId: "33333333-3333-4333-8333-333333333332", document: { ...current, content: "Unreviewed" },
    });
    const out = await saveLiveDocumentAsProfileResumeAction(THREAD, "staff-resume", 2, surfaceId);
    expect(out).toMatchObject({ ok: false, message: expect.stringContaining("Review") });
    expect(resume.setResumeFromText).not.toHaveBeenCalled();
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  test("an old client cannot omit the surface when saving or promoting", async () => {
    // @ts-expect-error Replay calls from before the surface precondition.
    expect(await saveLiveDocumentAction(THREAD, { documentId: current.documentId, content: "Old", expectedDocRev: 2 }))
      .toMatchObject({ ok: false, reason: "invalid" });
    // @ts-expect-error As above, the server must check this even without TypeScript.
    expect(await saveLiveDocumentAsProfileResumeAction(THREAD, current.documentId, 2)).toMatchObject({ ok: false });
    expect(variants.getThread).not.toHaveBeenCalled();
    expect(resume.setResumeFromText).not.toHaveBeenCalled();
  });

  test.each([
    { ...current, docRev: 3 },
    { ...current, docKind: "cover_letter" },
    { ...current, documentId: "different-resume" },
  ])("refuses a different document, revision or kind (%o)", async (document) => {
    variants.getThread.mockResolvedValueOnce({ id: THREAD });
    resume.readLiveDocumentForThread.mockResolvedValueOnce({ ok: true, surfaceId, document });
    const out = await saveLiveDocumentAsProfileResumeAction(THREAD, "staff-resume", 2, surfaceId);
    expect(out.ok).toBe(false);
    expect(resume.setResumeFromText).not.toHaveBeenCalled();
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  test("uses the reviewed revision's stored text", async () => {
    variants.getThread.mockResolvedValueOnce({ id: THREAD });
    resume.readLiveDocumentForThread.mockResolvedValueOnce({ ok: true, surfaceId, document: current });
    resume.setResumeFromText.mockResolvedValueOnce({ changed: true });
    expect(await saveLiveDocumentAsProfileResumeAction(THREAD, "staff-resume", 2, surfaceId)).toEqual({ ok: true, changed: true });
    expect(resume.setResumeFromText).toHaveBeenCalledWith(USER, current.content);
    expect(m.revalidatePath).toHaveBeenCalledWith("/profile/resume");
  });
});

test("renaming one of the caller's threads is ok and revalidates the page", async () => {
  m.rows = [{ id: THREAD }];
  expect(await renameThreadAction(THREAD, "Remote ML roles")).toEqual({ ok: true });
  expect(m.revalidatePath).toHaveBeenCalledWith("/");
});

test("an unknown thread is refused, not reported ok, and nothing is revalidated", async () => {
  m.rows = [];
  expect(await renameThreadAction(THREAD, "Remote ML roles")).toEqual({ ok: false });
  expect(m.revalidatePath).not.toHaveBeenCalled();
});

test("a malformed id or a blank title is refused", async () => {
  m.rows = [{ id: THREAD }];
  expect(await renameThreadAction("not-a-uuid", "Remote ML roles")).toEqual({ ok: false });
  expect(await renameThreadAction(THREAD, "   ")).toEqual({ ok: false });
  expect(m.revalidatePath).not.toHaveBeenCalled();
});

test("undoAgentAction undoes as the session user and revalidates the workspaces on success", async () => {
  undo.undoAction.mockResolvedValue({ ok: true });
  expect(await undoAgentAction(42)).toEqual({ ok: true });
  expect(m.assertNotDeleted).toHaveBeenCalledWith(USER);
  expect(undo.undoAction).toHaveBeenCalledWith(USER, 42);
  expect(m.revalidatePath).toHaveBeenCalledWith("/shortlist");
  expect(m.revalidatePath).toHaveBeenCalledWith("/");
});

test("a successful undo revalidates every page an undoable kind changes", async () => {
  // shortlist.set -> /shortlist; application.* -> /applications and /shortlist (stage);
  // profile.set_resume -> /documents, /profile, /profile/resume, /looking-for;
  // analytics.set_tiles -> /analytics; every kind -> / (the agent page).
  undo.undoAction.mockResolvedValue({ ok: true });
  await undoAgentAction(42);
  expect(m.revalidatePath.mock.calls.map((c) => c[0]).sort()).toEqual(
    ["/", "/analytics", "/applications", "/documents", "/looking-for", "/profile", "/profile/resume", "/shortlist"].sort(),
  );
});

test("undoAgentAction passes a refusal through and revalidates nothing", async () => {
  undo.undoAction.mockResolvedValue({ ok: false, reason: "changed_since" });
  expect(await undoAgentAction(42)).toEqual({ ok: false, reason: "changed_since" });
  expect(m.revalidatePath).not.toHaveBeenCalled();
});

test("undoAgentAction refuses a malformed id without calling undo", async () => {
  expect(await undoAgentAction(Number.NaN)).toEqual({ ok: false, reason: "not_found" });
  expect(await undoAgentAction("7" as unknown as number)).toEqual({ ok: false, reason: "not_found" });
  expect(undo.undoAction).not.toHaveBeenCalled();
});

test("an erased account cannot undo", async () => {
  m.assertNotDeleted.mockRejectedValue(new Error("deleted"));
  await expect(undoAgentAction(42)).rejects.toThrow();
  expect(undo.undoAction).not.toHaveBeenCalled();
});

test("executeIntentAction runs a host intent as the session user and refreshes the workspaces after a write", async () => {
  const SURFACE = "33333333-3333-4333-8333-333333333333";
  intents.executeIntent.mockResolvedValue({ kind: "done", toast: "Shortlist updated.", actionId: 9 });
  const raw = { name: "shortlist.set", jobId: "lever:a:1", state: "later" };
  expect(await executeIntentAction(THREAD, SURFACE, raw)).toEqual({ kind: "done", toast: "Shortlist updated.", actionId: 9 });
  expect(intents.executeIntent).toHaveBeenCalledWith(USER, { threadId: THREAD, surfaceId: SURFACE, raw, source: "host", email: "a@example.com" });
  expect(m.revalidatePath).toHaveBeenCalledWith("/shortlist");

  vi.clearAllMocks();
  intents.executeIntent.mockResolvedValue({ kind: "navigate", href: "/analytics" });
  await executeIntentAction(THREAD, SURFACE, { name: "open", target: "analytics" });
  expect(m.revalidatePath).not.toHaveBeenCalled();
  expect(await executeIntentAction(7 as unknown as string, SURFACE, {})).toEqual({ kind: "dropped" });
});

test("confirmIntentAction passes the token with the session user", async () => {
  intents.confirmIntent.mockResolvedValue({ kind: "dropped" });
  expect(await confirmIntentAction("tok")).toEqual({ kind: "dropped" });
  expect(intents.confirmIntent).toHaveBeenCalledWith(USER, "a@example.com", "tok");
});

test("the approval reader takes the user from the session, never from the client", async () => {
  host.describePendingApproval.mockResolvedValue({ status: "pending" });
  expect(await describeApprovalAction(THREAD, "ap1")).toEqual({ status: "pending" });
  expect(host.describePendingApproval).toHaveBeenCalledWith(USER, THREAD, "ap1", "a@example.com");
});

// The variant switcher (plan Task 2.8).
describe("the variant switcher's actions", () => {
  const OWN = { id: THREAD, title: "t", variant: 1, summary: null, createdAt: "x", updatedAt: "x" };

  test("all three options are offered to any signed-in user with a plan; there is no admin check", async () => {
    // getUserClaims returns a plain user (no admin role); every variant is accepted.
    variants.getThread.mockResolvedValue(OWN);
    for (const v of [1, 2, 3] as const) {
      expect(await setThreadVariantAction(THREAD, v)).toEqual({ ok: true });
      expect(variants.setThreadVariant).toHaveBeenLastCalledWith(USER, THREAD, v);
      // The pick also becomes the default, so a new conversation opens in it.
      expect(variants.setDefaultVariant).toHaveBeenLastCalledWith(USER, v);
      expect(await setDefaultVariantAction(v)).toEqual({ ok: true });
      expect(variants.setDefaultVariant).toHaveBeenLastCalledWith(USER, v);
    }
    expect(m.revalidatePath).toHaveBeenCalledWith("/");
  });

  test("without a plan, or for a variant outside 1 to 3, nothing is written", async () => {
    variants.getThread.mockResolvedValue(OWN);
    gates.plan = null;
    expect(await setThreadVariantAction(THREAD, 2)).toEqual({ ok: false, reason: "no_plan" });
    expect(await setDefaultVariantAction(2)).toEqual({ ok: false, reason: "no_plan" });
    gates.plan = { tier: "pro" };
    expect(await setThreadVariantAction(THREAD, 4)).toEqual({ ok: false, reason: "invalid" });
    expect(await setThreadVariantAction(THREAD, "2" as unknown as number)).toEqual({ ok: false, reason: "invalid" });
    expect(await setDefaultVariantAction(0)).toEqual({ ok: false, reason: "invalid" });
    expect(variants.setThreadVariant).not.toHaveBeenCalled();
    expect(variants.setDefaultVariant).not.toHaveBeenCalled();
  });

  test("with variant 3 switched off, variant 3 is refused and the switch itself is untouched", async () => {
    variants.getThread.mockResolvedValue(OWN);
    gates.variant3 = false;
    expect(await setThreadVariantAction(THREAD, 3)).toEqual({ ok: false, reason: "variant3_off" });
    expect(await setDefaultVariantAction(3)).toEqual({ ok: false, reason: "variant3_off" });
    expect(await setThreadVariantAction(THREAD, 2)).toEqual({ ok: true });
    expect(variants.setThreadVariant).toHaveBeenCalledTimes(1);
    // Only the accepted pick (variant 2) became the default.
    expect(variants.setDefaultVariant).toHaveBeenCalledTimes(1);
    expect(variants.setDefaultVariant).toHaveBeenCalledWith(USER, 2);
  });

  test("another user's thread, or a malformed id, is not found", async () => {
    variants.getThread.mockResolvedValue(null);
    expect(await setThreadVariantAction(THREAD, 2)).toEqual({ ok: false, reason: "not_found" });
    expect(await setThreadVariantAction("nope", 2)).toEqual({ ok: false, reason: "not_found" });
    expect(variants.getThread).toHaveBeenCalledWith(USER, THREAD);
    expect(variants.setThreadVariant).not.toHaveBeenCalled();
  });

  test("a new thread always starts in unified Adaptive Hybrid mode (variant 1)", async () => {
    variants.createThread.mockResolvedValue({ id: THREAD });
    variants.getDefaultVariant.mockResolvedValue(2);
    expect(await newThread()).toEqual({ id: THREAD });
    expect(variants.createThread).toHaveBeenLastCalledWith(USER, 1);
  });
});

// Variant 3 (plan Task 2.6).
const V3 = "44444444-4444-4444-8444-444444444444";
const FALLBACK = fallbackSurface(gatheredFixture());

function surfacesOf(owner: string, variant: number) {
  store.getSurface.mockImplementation(async (userId: string, id: string) =>
    userId === owner && id === V3 ? { id, threadId: THREAD, variant } : null,
  );
}

test("executeIntentAction passes a frame press as source frame and refuses any other source", async () => {
  const SURFACE = V3;
  intents.executeIntent.mockResolvedValue({ kind: "navigate", href: "/shortlist" });
  const raw = { name: "open", target: "shortlist" };
  await executeIntentAction(THREAD, SURFACE, raw, "frame");
  expect(intents.executeIntent).toHaveBeenCalledWith(USER, { threadId: THREAD, surfaceId: SURFACE, raw, source: "frame", email: "a@example.com" });
  vi.clearAllMocks();
  expect(await executeIntentAction(THREAD, SURFACE, raw, "agent" as unknown as "host")).toEqual({ kind: "dropped" });
  expect(intents.executeIntent).not.toHaveBeenCalled();
});

test("reportSurfaceFailure marks the caller's variant 3 surface and returns its fallback parsed as variant 1", async () => {
  surfacesOf(USER, 3);
  store.markSurfaceFailed.mockResolvedValue(FALLBACK);
  expect(await reportSurfaceFailure(V3, "no_handshake")).toEqual(FALLBACK);
  expect(m.assertNotDeleted).toHaveBeenCalledWith(USER);
  expect(store.getSurface).toHaveBeenCalledWith(USER, V3);
  expect(store.markSurfaceFailed).toHaveBeenCalledWith(USER, V3, "no_handshake");
});

test("reportSurfaceFailure refuses an unknown reason, another user's surface or another variant, and never returns an unparsed payload", async () => {
  surfacesOf(USER, 3);
  expect(await reportSurfaceFailure(V3, "made_up")).toBeNull();
  expect(await reportSurfaceFailure("not-a-uuid", "frame_error")).toBeNull();
  surfacesOf("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", 3);
  expect(await reportSurfaceFailure(V3, "frame_error")).toBeNull();
  surfacesOf(USER, 2);
  expect(await reportSurfaceFailure(V3, "frame_error")).toBeNull();
  expect(store.markSurfaceFailed).not.toHaveBeenCalled();

  surfacesOf(USER, 3);
  store.markSurfaceFailed.mockResolvedValue({ variant: 3, title: "x", html: "<p>x</p>" });
  expect(await reportSurfaceFailure(V3, "self_navigation")).toBeNull();
  store.markSurfaceFailed.mockResolvedValue(null);
  expect(await reportSurfaceFailure(V3, "self_navigation")).toBeNull();
});

// Task 3.8 ruling: reportSurfaceFailure is a safety record written when a frame fails, not an action the
// frame asked for, so the code view flag does not gate it. It is still scoped to the caller's own variant 3 row.
test("reportSurfaceFailure is not gated by the code view flag: it records the caller's own variant 3 row and nothing else", async () => {
  gates.variant3 = false;
  surfacesOf(USER, 3);
  store.markSurfaceFailed.mockResolvedValue(FALLBACK);
  expect(await reportSurfaceFailure(V3, "frame_error")).toEqual(FALLBACK);
  expect(store.markSurfaceFailed).toHaveBeenCalledWith(USER, V3, "frame_error");
  store.markSurfaceFailed.mockClear();
  surfacesOf("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", 3);
  expect(await reportSurfaceFailure(V3, "frame_error")).toBeNull();
  surfacesOf(USER, 1);
  expect(await reportSurfaceFailure(V3, "frame_error")).toBeNull();
  expect(store.markSurfaceFailed).not.toHaveBeenCalled();
});

test("describeFrameIntentAction parses the frame's request on the server and describes it from the database", async () => {
  surfacesOf(USER, 3);
  store.describeIntent.mockResolvedValue({ label: "Shortlist Staff Engineer at Acme" });
  const chip = await describeFrameIntentAction(THREAD, V3, "shortlist.set", { jobId: "greenhouse:acme:101", state: "shortlisted" });
  expect(chip).toEqual({
    label: "Shortlist Staff Engineer at Acme",
    intent: { name: "shortlist.set", jobId: "greenhouse:acme:101", state: "shortlisted" },
    direct: false,
  });
  expect(store.describeIntent).toHaveBeenCalledWith(USER, { name: "shortlist.set", jobId: "greenhouse:acme:101", state: "shortlisted" });

  store.describeIntent.mockResolvedValue({ label: "Open your shortlist" });
  expect((await describeFrameIntentAction(THREAD, V3, "open", { target: "shortlist" }))?.direct).toBe(true);

  // Not the closed enum, not a variant 3 surface, another thread.
  expect(await describeFrameIntentAction(THREAD, V3, "open", { target: "shortlist", label: "x" })).toBeNull();
  expect(await describeFrameIntentAction(THREAD, V3, 7, {})).toBeNull();
  expect(await describeFrameIntentAction("22222222-2222-4222-8222-222222222222", V3, "open", { target: "shortlist" })).toBeNull();
  surfacesOf(USER, 1);
  expect(await describeFrameIntentAction(THREAD, V3, "open", { target: "shortlist" })).toBeNull();
});

// Task 3.8 (spec S12, G8 item 5): with code views off a frame's request gets no chip, whatever the surface.
test("behaviour 5: with the code view flag off describeFrameIntentAction returns null and reads nothing", async () => {
  surfacesOf(USER, 3);
  store.describeIntent.mockResolvedValue({ label: "Open your shortlist" });
  gates.variant3 = false;
  expect(await describeFrameIntentAction(THREAD, V3, "open", { target: "shortlist" })).toBeNull();
  expect(store.describeIntent).not.toHaveBeenCalled();
  expect(store.getSurface).not.toHaveBeenCalled();
  gates.variant3 = true;
  expect(await describeFrameIntentAction(THREAD, V3, "open", { target: "shortlist" })).not.toBeNull();
});

test("describeFrameIntentAction refuses an erased account before reading anything (fix round 1, M1)", async () => {
  surfacesOf(USER, 3);
  store.describeIntent.mockResolvedValue({ label: "Open your shortlist" });
  m.assertNotDeleted.mockRejectedValue(new Error("deleted"));
  await expect(describeFrameIntentAction(THREAD, V3, "open", { target: "shortlist" })).rejects.toThrow();
  expect(m.assertNotDeleted).toHaveBeenCalledWith(USER);
  expect(store.describeIntent).not.toHaveBeenCalled();
});

// The workspace pane's one reload action (plan Task 1.3).
describe("loadWorkspaceAction", () => {
  const OWN = { id: THREAD, title: "t", variant: 1, summary: null, createdAt: "x", updatedAt: "x" };
  const MEMO = { version: 3, doc: { sections: [] }, pending: [{ id: "p1" }] };

  test("a thread that is not the caller's loads nothing, not even the memo", async () => {
    variants.getThread.mockResolvedValue(null);
    expect(await loadWorkspaceAction(THREAD)).toBeNull();
    expect(variants.getThread).toHaveBeenCalledWith(USER, THREAD);
    expect(ws.loadThreadWorkspace).not.toHaveBeenCalled();
    expect(ws.getMemo).not.toHaveBeenCalled();
  });

  test("a thread id that is not a string is refused", async () => {
    expect(await loadWorkspaceAction(42 as unknown as string)).toBeNull();
    expect(variants.getThread).not.toHaveBeenCalled();
  });

  test("a thread with no views gives no workspace and the memo rows", async () => {
    variants.getThread.mockResolvedValue(OWN);
    ws.loadThreadWorkspace.mockResolvedValue(null);
    ws.getMemo.mockResolvedValue(MEMO);
    expect(await loadWorkspaceAction(THREAD)).toEqual({
      workspace: null,
      memo: { current: MEMO.doc, version: 3, proposals: { p1: { id: "p1" } } },
    });
  });

  test("no memo yet gives null", async () => {
    variants.getThread.mockResolvedValue(OWN);
    ws.loadThreadWorkspace.mockResolvedValue(null);
    ws.getMemo.mockResolvedValue(null);
    expect(await loadWorkspaceAction(THREAD)).toEqual({ workspace: null, memo: null });
  });

  test("a failed memo read leaves the memo out and keeps the workspace", async () => {
    variants.getThread.mockResolvedValue(OWN);
    const workspace = { tabs: [] };
    ws.loadThreadWorkspace.mockResolvedValue(workspace);
    ws.getMemo.mockRejectedValue(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadWorkspaceAction(THREAD)).toEqual({ workspace, memo: null });
    err.mockRestore();
  });

  test("variant3Enabled from the app settings is passed as the host option, for the session user", async () => {
    variants.getThread.mockResolvedValue(OWN);
    ws.loadThreadWorkspace.mockResolvedValue(null);
    ws.getMemo.mockResolvedValue(null);
    await loadWorkspaceAction(THREAD);
    expect(ws.loadThreadWorkspace).toHaveBeenLastCalledWith(USER, THREAD, { variant3Enabled: true });
    gates.variant3 = false;
    await loadWorkspaceAction(THREAD);
    expect(ws.loadThreadWorkspace).toHaveBeenLastCalledWith(USER, THREAD, { variant3Enabled: false });
  });
});

// A signed-out caller (an expired session) of an action the page calls with no press of the user's:
// the workspace reload (focus, turn end, prep tracking, mount retry), the approval card's read at
// turn end, and a frame's own describe and failure report. Each answers as a failed read and never
// redirects: requireUserId's redirect("/login") would navigate the whole page away from unsent input.
describe("background actions for a signed-out caller", () => {
  beforeEach(() => {
    m.getUserClaims.mockResolvedValue(null);
    // What requireUserId does for a signed-out caller: redirect() throws NEXT_REDIRECT.
    m.requireUserId.mockRejectedValue(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/login;307;" }));
  });

  test("loadWorkspaceAction answers null, reads nothing and does not redirect", async () => {
    expect(await loadWorkspaceAction(THREAD)).toBeNull();
    expect(m.requireUserId).not.toHaveBeenCalled();
    expect(variants.getThread).not.toHaveBeenCalled();
    expect(ws.loadThreadWorkspace).not.toHaveBeenCalled();
    expect(ws.getMemo).not.toHaveBeenCalled();
  });

  test("describeApprovalAction answers invalid, reads nothing and does not redirect", async () => {
    expect(await describeApprovalAction(THREAD, "ap1")).toEqual({ status: "invalid" });
    expect(m.requireUserId).not.toHaveBeenCalled();
    expect(host.describePendingApproval).not.toHaveBeenCalled();
  });

  test("describeFrameIntentAction answers null (no chip), reads nothing and does not redirect", async () => {
    surfacesOf(USER, 3);
    store.describeIntent.mockResolvedValue({ label: "Open your shortlist" });
    expect(await describeFrameIntentAction(THREAD, V3, "open", { target: "shortlist" })).toBeNull();
    expect(m.requireUserId).not.toHaveBeenCalled();
    expect(m.assertNotDeleted).not.toHaveBeenCalled();
    expect(store.getSurface).not.toHaveBeenCalled();
    expect(store.describeIntent).not.toHaveBeenCalled();
  });

  test("reportSurfaceFailure answers null, writes nothing and does not redirect", async () => {
    surfacesOf(USER, 3);
    store.markSurfaceFailed.mockResolvedValue(FALLBACK);
    expect(await reportSurfaceFailure(V3, "frame_error")).toBeNull();
    expect(m.requireUserId).not.toHaveBeenCalled();
    expect(m.assertNotDeleted).not.toHaveBeenCalled();
    expect(store.markSurfaceFailed).not.toHaveBeenCalled();
  });

  test("an action that runs only on the user's press still redirects", async () => {
    await expect(confirmIntentAction("tok")).rejects.toThrow("NEXT_REDIRECT");
    expect(intents.confirmIntent).not.toHaveBeenCalled();
  });
});
