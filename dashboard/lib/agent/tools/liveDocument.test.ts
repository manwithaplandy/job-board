import { beforeEach, describe, expect, test, vi } from "vitest";
import { emptyGathered } from "@/lib/agent/gathered";
import { redactForStorage, type AgentUIMessage } from "@/lib/agent/messageCodec";
import { OMITTED_DOCUMENT } from "@/lib/agent/omittedMarker";
import type { ToolCtx } from "@/lib/agent/tools";
import { assertNoUserIdInput } from "@/lib/agent/tools/assertNoUserIdInput";
import {
  liveDocumentTools,
  runCommentLiveDocument,
  runCreateLiveDocument,
  runReadLiveDocument,
  runUpdateLiveDocument,
} from "@/lib/agent/tools/liveDocument";
import {
  commentLiveDocumentByUser,
  listLiveDocumentVersions,
  restoreLiveDocumentVersionByUser,
  updateLiveDocumentByUser,
} from "@/lib/agent/workspace/liveDocumentStore";
import { applyOps } from "@/lib/agent/workspace/ops";
import { parseWorkspacePayload } from "@/lib/agent/workspace/schema";

// In-memory surface store mimicking agent_surfaces + agent_save_surface + readWorkspaceBase.
interface StoredRow {
  id: string;
  userId: string;
  threadId: string;
  runId: string | null;
  variant: 1 | 2 | 3;
  payload: Record<string, unknown>;
  fallbackPayload: Record<string, unknown> | null;
  gathered: Record<string, unknown>;
  outcome: "valid" | "repaired" | "fallback";
  failure: string | null;
  supersedes: string | null;
  rerenderOf: string | null;
  model: string | null;
  latencyMs: number | null;
  outputTokens: number | null;
  createdAt: string;
}

const mem = vi.hoisted(() => ({
  rows: [] as StoredRow[],
  runLive: true,
  seq: 0,
}));

function nextUuid(): string {
  mem.seq += 1;
  return `00000000-0000-4000-8000-${String(mem.seq).padStart(12, "0")}`;
}

vi.mock("@/lib/db", () => ({
  withUserSql: vi.fn(async (_userId: string, fn: (tx: unknown) => Promise<unknown>) => {
    const tx = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join(" ");
      if (q.includes("pg_advisory_xact_lock")) return [];
      if (q.includes("FROM agent_runs")) return mem.runLive ? [{ "1": 1 }] : [];
      if (q.includes("WITH RECURSIVE chain")) {
        const startId = String(values[0]);
        const out: Array<{ id: string; payload: unknown }> = [];
        let cur = mem.rows.find((r) => r.id === startId);
        while (cur && out.length < 25) {
          out.push({ id: cur.id, payload: cur.payload });
          cur = cur.supersedes ? mem.rows.find((r) => r.id === cur!.supersedes) : undefined;
        }
        return out;
      }
      return [];
    };
    return fn(tx);
  }),
}));

vi.mock("@/lib/agent/workspace/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agent/workspace/store")>();
  return {
    ...actual,
    readWorkspaceBase: vi.fn(async (_tx: unknown, userId: string, threadId: string) => {
      const heads = mem.rows
        .filter((r) => r.userId === userId && r.threadId === threadId && r.variant === 1 && r.payload.version === 3)
        .sort((a, b) => Number(b.payload.rev ?? 0) - Number(a.payload.rev ?? 0));
      const head = heads[0];
      if (!head) return null;
      const { rev, ...rest } = head.payload as { rev: number } & Record<string, unknown>;
      return { payload: rest, rev, headId: head.id };
    }),
  };
});

vi.mock("@/lib/agent/surfaces/store", () => ({
  saveSurface: vi.fn(async (_tx: unknown, a: Record<string, unknown>) => {
    const id = nextUuid();
    mem.rows.push({
      id,
      userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      threadId: String(a.threadId),
      runId: (a.runId as string | null) ?? null,
      variant: a.variant as 1 | 2 | 3,
      payload: structuredClone(a.payload as Record<string, unknown>),
      fallbackPayload: (a.fallbackPayload as Record<string, unknown> | null) ?? null,
      gathered: structuredClone(a.gathered as Record<string, unknown>),
      outcome: a.outcome as "valid" | "repaired" | "fallback",
      failure: null,
      supersedes: (a.supersedes as string | null) ?? null,
      rerenderOf: null,
      model: (a.model as string | null) ?? null,
      latencyMs: null,
      outputTokens: null,
      createdAt: new Date().toISOString(),
    });
    return id;
  }),
  listReferencedRowsTx: vi.fn(async (_tx: unknown, userId: string, threadId: string, ids: readonly string[]) => {
    const owned = mem.rows.filter((r) => r.userId === userId && r.threadId === threadId);
    const rows = owned.filter((r) => ids.includes(r.id));
    const earlierIds: Record<string, string[]> = {};
    for (const row of rows) {
      let previous = owned.find((r) => r.id === row.supersedes);
      while (previous) {
        (earlierIds[row.id] ??= []).push(previous.id);
        previous = owned.find((r) => r.id === previous?.supersedes);
      }
    }
    return { rows, earlierIds };
  }),
}));

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const THREAD_ID = "11111111-1111-4111-8111-111111111111";
const RUN_ID = "22222222-2222-4222-8222-222222222222";

function makeCtx(extra: Partial<ToolCtx> = {}): ToolCtx {
  return {
    userId: USER_ID,
    email: "me@example.test",
    threadId: THREAD_ID,
    runId: RUN_ID,
    variant: 1,
    unattended: false,
    gathered: emptyGathered(),
    repairsLeft: { n: 1 },
    views: { used: 0 },
    edits: { reserved: 0, invalid: 0, invalidStep: null },
    documentsRead: { n: 0 },
    fromView: false,
    modelId: "test-model",
    ...extra,
  };
}

beforeEach(() => {
  mem.rows = [];
  mem.runLive = true;
  mem.seq = 0;
});

// A normal chat can drop a tab then create another document with the same slug.
async function recreateResume() {
  const creator = makeCtx();
  const reader = makeCtx();
  const draft = { title: "Staff Resume", kind: "resume" as const, content: "Original" };
  const original = await runCreateLiveDocument(creator, draft);
  if (original.outcome !== "valid") throw new Error("expected original");
  await runReadLiveDocument(reader, { documentId: original.documentId });
  const other = await runCreateLiveDocument(creator, { ...draft, title: "Other" });
  if (other.outcome !== "valid") throw new Error("expected second tab");
  const head = mem.rows.find((row) => row.id === other.workspaceSurfaceId);
  const base = parseWorkspacePayload(head?.payload);
  if (!head || !base) throw new Error("expected workspace");
  const removed = applyOps(base, { ops: [{ op: "remove_tab", tabId: original.tabId }] }, {
    turn: creator.gathered, fromView: false, codeViewsEnabled: true, codeRows: {},
  });
  if (!removed.ok) throw new Error(removed.errors.join(", "));
  mem.rows.push({ ...head, id: nextUuid(), supersedes: head.id, payload: { ...removed.next, rev: base.rev + 1 } });
  const replacement = await runCreateLiveDocument(makeCtx(), { ...draft, content: "Replacement" });
  if (replacement.outcome !== "valid") throw new Error("expected replacement");
  expect(replacement).toMatchObject({ tabId: original.tabId, documentId: original.documentId, docRev: 1 });
  expect(replacement.surfaceId).not.toBe(original.surfaceId);
  return { creator, reader, original, replacement, documentId: original.documentId };
}

describe("live document tool schemas", () => {
  test("no live document tool accepts a userId input", async () => {
    const tools = liveDocumentTools(makeCtx());
    await assertNoUserIdInput(tools);
    expect(Object.keys(tools).sort()).toEqual([
      "comment_live_document",
      "create_live_document",
      "read_live_document",
      "update_live_document",
    ]);
  });
});

describe("end-to-end live document collaboration lifecycle", () => {
  test("a stale user save conflicts with a replacement at the same slug and revision", async () => {
    const { original, replacement, documentId } = await recreateResume();
    const save = (expectedSurfaceId: string) => updateLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId, content: "User draft", expectedDocRev: 1, expectedSurfaceId,
    });
    const before = mem.rows.length;
    expect(await save(original.surfaceId)).toMatchObject({
      ok: false, reason: "conflict", currentDocRev: 1, currentSurfaceId: replacement.surfaceId,
      currentDocument: { content: "Replacement" },
    });
    expect(await updateLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId, content: "Wrong revision", expectedDocRev: 2, expectedSurfaceId: replacement.surfaceId,
    })).toMatchObject({ ok: false, reason: "conflict" });
    expect(mem.rows.length).toBe(before);
    expect(await save(replacement.surfaceId)).toMatchObject({ ok: true, document: { docRev: 2, content: "User draft" } });
  });

  test("the assistant can immediately edit the surface it just created", async () => {
    const turn = makeCtx();
    const result = await runCreateLiveDocument(turn, { title: "Staff Resume", kind: "resume", content: "New" });
    if (result.outcome !== "valid") throw new Error("expected created document");
    expect(await runUpdateLiveDocument(turn, { documentId: result.documentId, content: "Revised" }))
      .toMatchObject({ outcome: "valid", docRev: 2 });
  });

  test("a turn that created or read the removed draft must read the replacement before rewriting it", async () => {
    const { creator, reader, documentId } = await recreateResume();
    const update = (ctx: ToolCtx) => runUpdateLiveDocument(ctx, { documentId, content: "Assistant edit" });
    for (const turn of [creator, reader]) {
      expect(await update(turn)).toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("read_live_document")] });
    }
    // Even an unanchored comment written about the old v1 must not move to its replacement.
    expect(await runCommentLiveDocument(reader, { documentId, action: "add", body: "Note" }))
      .toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("read_live_document")] });
    expect(await update(reader)).toMatchObject({ outcome: "invalid" });
    expect(await runReadLiveDocument(reader, { documentId })).toMatchObject({
      status: "ok", content: expect.stringContaining("Replacement"),
    });
    expect(await update(reader)).toMatchObject({ outcome: "valid", docRev: 2 });
  });

  test("a reused comment id cannot receive a reply or resolution meant for a deleted comment", async () => {
    const owner = makeCtx();
    const reader = makeCtx();
    const created = await runCreateLiveDocument(owner, { title: "Résumé", kind: "resume", content: "Summary" });
    if (created.outcome !== "valid") throw new Error("expected document");
    const { documentId } = created;
    const add = (expectedSurfaceId: string, body: string) =>
      commentLiveDocumentByUser(USER_ID, THREAD_ID, { documentId, action: "add", body, expectedSurfaceId });
    const original = await add(created.surfaceId, "Check the heading.");
    if (!original.ok) throw new Error("expected original comment");
    expect(original.commentId).toBe("c-1");
    await runReadLiveDocument(reader, { documentId });
    const deleted = await commentLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId, action: "delete", commentId: "c-1", expectedSurfaceId: original.surfaceId,
    });
    if (!deleted.ok) throw new Error("expected deletion");
    expect(await add(deleted.surfaceId, "Remove private details.")).toMatchObject({ ok: true, commentId: "c-1" });
    const before = mem.rows.length;
    for (const action of ["reply", "resolve"] as const) {
      expect(await runCommentLiveDocument(reader, { documentId, action, commentId: "c-1", body: "The heading looks good." }))
        .toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("read_live_document")] });
    }
    expect(await runCommentLiveDocument(reader, { documentId, action: "add", quote: "Summary", body: "Old note" }))
      .toMatchObject({ outcome: "invalid" });
    expect(mem.rows).toHaveLength(before);
    expect(await runReadLiveDocument(reader, { documentId }))
      .toMatchObject({ comments: [{ body: "Remove private details.", status: "open", replies: [] }] });
    expect(await runCommentLiveDocument(reader, { documentId, action: "resolve", commentId: "c-1" }))
      .toMatchObject({ outcome: "valid" });
    expect(await runCommentLiveDocument(reader, { documentId, action: "reopen", commentId: "c-1" }))
      .toMatchObject({ outcome: "valid" });
  });

  test("comments and a history restore cannot target a replacement using the old surface", async () => {
    const { original, replacement, documentId } = await recreateResume();
    const before = mem.rows.length;
    expect(await commentLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId, action: "add", body: "Old note", expectedSurfaceId: original.surfaceId,
    })).toMatchObject({ ok: false });
    for (const head of [original.surfaceId, replacement.surfaceId]) {
      expect(await restoreLiveDocumentVersionByUser(USER_ID, THREAD_ID, documentId, original.surfaceId, head))
        .toMatchObject({ ok: false });
    }
    expect(mem.rows.length).toBe(before);
  });

  test("an assistant rewrite cannot replace a human edit made since the last read", async () => {
    const ctx = makeCtx();
    const created = await runCreateLiveDocument(ctx, {
      title: "Résumé", documentId: "my-resume", kind: "resume", content: "First version",
    });
    if (created.outcome !== "valid") throw new Error("expected a document");
    const { documentId } = created;
    const turn = makeCtx();
    const replace = () => runUpdateLiveDocument(turn, { documentId, content: "Assistant revision" });
    expect(await replace()).toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("read_live_document")] });
    expect(await runReadLiveDocument(turn, { documentId })).toMatchObject({ status: "ok", docRev: 1 });
    expect(await updateLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId, content: "Human edit", expectedDocRev: 1, expectedSurfaceId: created.surfaceId,
    })).toMatchObject({ ok: true, document: { docRev: 2 } });
    expect(await replace()).toMatchObject({ outcome: "invalid", errors: [expect.stringContaining("read_live_document")] });
    expect(await runReadLiveDocument(turn, { documentId })).toMatchObject({
      status: "ok", docRev: 2, content: expect.stringContaining("Human edit"),
    });
    expect(await replace()).toMatchObject({ outcome: "valid", docRev: 3 });
    expect(await runUpdateLiveDocument(turn, { documentId, title: "Updated résumé" }))
      .toMatchObject({ outcome: "valid", docRev: 4 });
    const comment = () => runCommentLiveDocument(turn, { documentId, action: "add", body: "Check the last bullet." });
    expect(await comment()).toMatchObject({ outcome: "valid", docRev: 5 });
    const sixth = await replace();
    expect(sixth).toMatchObject({ outcome: "valid", docRev: 6 });
    if (sixth.outcome !== "valid") throw new Error("expected updated document");
    expect(await updateLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId, content: "Another human edit", expectedDocRev: 6, expectedSurfaceId: sixth.surfaceId,
    })).toMatchObject({ ok: true });
    // A comment on the new version does not tell the assistant its revised text.
    expect(await comment()).toMatchObject({ outcome: "valid", docRev: 8 });
    expect(await replace()).toMatchObject({ outcome: "invalid" });
    expect(await runReadLiveDocument(turn, { documentId })).toMatchObject({
      status: "ok", content: expect.stringContaining("Another human edit"),
    });
  });

  test("agent creates, human edits & comments, agent reads/updates/resolves, and user restores version", async () => {
    const ctx = makeCtx();

    // 1. Agent creates a live resume with an initial anchored comment
    const created = await runCreateLiveDocument(ctx, {
      title: "Staff Engineer Résumé",
      kind: "resume",
      content: "# Alex Rivera\n\n## Experience\n\n- Built payment routing service.",
      comments: [{ quote: "Built payment routing service.", body: "What transaction volume did this handle?" }],
    });
    expect(created.outcome).toBe("valid");
    if (created.outcome !== "valid") throw new Error("expected valid");
    expect(created.documentId).toBe("staff-engineer-resume");
    expect(created.docRev).toBe(1);
    expect(created.rev).toBe(1);
    expect(created.commentIds).toEqual(["c-1"]);
    expect(created.receipt.text).toBe("Created live document Staff Engineer Résumé");
    expect(created.index).toContain("openComments=1 editedBy=agent");
    const v1SurfaceId = created.surfaceId;

    // 2. Human replies to agent's comment and adds their own comment
    const humanReply = await commentLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId: created.documentId,
      expectedSurfaceId: v1SurfaceId,
      action: "reply",
      commentId: "c-1",
      body: "It processed $1.2B annually at 99.99% uptime.",
    });
    expect(humanReply.ok).toBe(true);
    if (!humanReply.ok) throw new Error("expected ok");
    expect(humanReply.document.docRev).toBe(2);
    expect(humanReply.document.comments[0].replies).toHaveLength(1);

    const humanComment = await commentLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId: created.documentId,
      expectedSurfaceId: humanReply.surfaceId,
      action: "add",
      quote: "# Alex Rivera",
      body: "Add my Seattle location under my name.",
    });
    expect(humanComment.ok).toBe(true);
    if (!humanComment.ok) throw new Error("expected ok");
    expect(humanComment.commentId).toBe("c-2");

    // 3. Human makes a direct edit; stale expectedDocRev produces a clean conflict
    const staleEdit = await updateLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId: created.documentId,
      content: "# Alex Rivera\nSeattle, WA\n\n## Experience\n\n- Built payment routing service.",
      expectedDocRev: 1,
      expectedSurfaceId: v1SurfaceId,
    });
    expect(staleEdit.ok).toBe(false);
    if (staleEdit.ok) throw new Error("expected conflict");
    expect(staleEdit.reason).toBe("conflict");
    expect(staleEdit).toMatchObject({ currentSurfaceId: humanComment.surfaceId, currentEarlierIds: [humanReply.surfaceId, v1SurfaceId] });

    const directEdit = await updateLiveDocumentByUser(USER_ID, THREAD_ID, {
      documentId: created.documentId,
      content: "# Alex Rivera\nSeattle, WA\n\n## Experience\n\n- Built payment routing service.",
      expectedDocRev: 3,
      expectedSurfaceId: humanComment.surfaceId,
    });
    expect(directEdit.ok).toBe(true);
    if (!directEdit.ok) throw new Error("expected ok");
    expect(directEdit.document.docRev).toBe(4);
    expect(directEdit.document.updatedBy).toBe("user");

    // 4. Agent reads live document (even omitting documentId when only one exists)
    const read = await runReadLiveDocument(ctx, {});
    expect(read.status).toBe("ok");
    if (read.status !== "ok") throw new Error("expected ok");
    expect(read.docRev).toBe(4);
    expect(read.updatedBy).toBe("user");
    expect(read.openCommentCount).toBe(2);
    expect(read.content).toContain("<live_document>");
    expect(read.content).toContain("Seattle, WA");
    expect(read.comments[0].replies[0].body).toContain("$1.2B annually");

    // 5. Agent updates via targeted find/replace and atomically resolves both comments
    const updated = await runUpdateLiveDocument(ctx, {
      documentId: created.documentId,
      edits: [
        {
          find: "- Built payment routing service.",
          replace: "- Architected payment routing service processing $1.2B annually at 99.99% uptime.",
        },
      ],
      summary: "Added payment scale & reliability metrics",
      resolveCommentIds: ["c-1", "c-2"],
    });
    expect(updated.outcome).toBe("valid");
    if (updated.outcome !== "valid") throw new Error("expected valid");
    expect(updated.docRev).toBe(5);
    expect(updated.index).toContain("docRev=5 openComments=0 editedBy=agent");

    // 6. Agent adds a follow-up comment and resolves/reopens
    const agentComment = await runCommentLiveDocument(ctx, {
      action: "add",
      documentId: created.documentId,
      quote: "$1.2B annually",
      body: "Strong quantification! Want to add a Skills section next?",
    });
    expect(agentComment.outcome).toBe("valid");
    if (agentComment.outcome !== "valid") throw new Error("expected valid");
    expect(agentComment.commentId).toBe("c-3");

    // 7. Version history walks supersedes chain and user can restore v1 forward
    const versions = await listLiveDocumentVersions(USER_ID, THREAD_ID, created.documentId);
    expect(versions.map((v) => v.docRev)).toEqual([6, 5, 4, 3, 2, 1]);

    expect(await restoreLiveDocumentVersionByUser(USER_ID, THREAD_ID, created.documentId, v1SurfaceId, humanComment.surfaceId))
      .toMatchObject({ ok: false });
    const restored = await restoreLiveDocumentVersionByUser(USER_ID, THREAD_ID, created.documentId, v1SurfaceId, agentComment.surfaceId);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error("expected ok");
    expect(restored.document.docRev).toBe(7);
    expect(restored.document.content).toContain("- Built payment routing service.");
    expect(restored.document.changeSummary).toBe("Restored from v1");
  });

  test("redacts live document bulk text in stored message history", () => {
    const msg: AgentUIMessage = {
      id: "m1",
      role: "assistant",
      parts: [
        {
          type: "tool-create_live_document",
          toolCallId: "tc1",
          state: "output-available",
          input: { title: "My Résumé", content: "# Secret Full Resume Text" },
          output: { outcome: "valid", documentId: "my-resume" },
        },
        {
          type: "tool-update_live_document",
          toolCallId: "tc2",
          state: "output-available",
          input: { documentId: "my-resume", edits: [{ find: "old bullet", replace: "new bullet" }] },
          output: { outcome: "valid", documentId: "my-resume" },
        },
        {
          type: "tool-read_live_document",
          toolCallId: "tc3",
          state: "output-available",
          input: { documentId: "my-resume" },
          output: {
            status: "ok",
            documentId: "my-resume",
            tabId: "my-resume-tab",
            title: "My Résumé",
            kind: "resume",
            docRev: 2,
            updatedBy: "user",
            updatedAt: "2026-12-10T18:00:00.000Z",
            content: "<live_document>\nFull body\n</live_document>",
            openCommentCount: 0,
            comments: [],
            rev: 2,
            index: "<workspace_index rev=\"2\"></workspace_index>",
          },
        },
      ],
    };

    const redacted = redactForStorage(msg);
    const createPart = redacted.parts[0] as { input: { title: string; content: string } };
    expect(createPart.input.title).toBe("My Résumé");
    expect(createPart.input.content).toBe(OMITTED_DOCUMENT);

    const updatePart = redacted.parts[1] as { input: { edits: Array<{ find: string; replace: string }> } };
    expect(updatePart.input.edits[0]).toEqual({ find: OMITTED_DOCUMENT, replace: OMITTED_DOCUMENT });

    const readPart = redacted.parts[2] as { output: { content: string | null; contentOmitted?: boolean; docRev: number } };
    expect(readPart.output.content).toBeNull();
    expect(readPart.output.contentOmitted).toBe(true);
    expect(readPart.output.docRev).toBe(2);
  });
});
