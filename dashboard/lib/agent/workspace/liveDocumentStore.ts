// Server-only persistence for interactive live documents (résumés, cover letters, notes).
// Each document revision is stored as an immutable `agent_surfaces` row (variant = 1,
// payload.version = 4, supersedes = previous surface id) and linked from the conversation's
// workspace head row (variant = 1, payload.version = 3) as a `LiveDocument` element.
//
// Both agent tool calls and human direct edits/comments acquire the same per-thread advisory
// lock (`WORKSPACE_LOCK_PREFIX`) so concurrent edits serialize cleanly and the workspace rev
// always moves monotonically forward.
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { withUserSql } from "@/lib/db";
import { emptyGathered } from "@/lib/agent/gathered";
import type { LiveDocumentRevision, ToolCtx } from "@/lib/agent/tools";
import { listReferencedRowsTx, saveSurface } from "@/lib/agent/surfaces/store";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { WORKSPACE_LOCK_PREFIX } from "@/lib/agent/workspace/lockKey";
import {
  applyDocumentEdits,
  cleanDocumentTitle,
  LIVE_DOC_KINDS,
  LIVE_DOC_LIMITS,
  LIVE_DOCUMENT_VERSION,
  nextCommentId,
  nextReplyId,
  openCommentsCount,
  parseLiveDocumentPayload,
  slugifyDocumentId,
  tabLabelForDocument,
  validateDocumentText,
  type DocumentEdit,
  type LiveDocAuthor,
  type LiveDocKind,
  type LiveDocumentComment,
  type LiveDocumentPayload,
  type LiveDocumentVersionSummary,
} from "@/lib/agent/workspace/liveDocument";
import type { Receipt } from "@/lib/agent/workspace/receipt";
import { parseWorkspacePayload, SlugSchema, type WorkspaceElement, type WorkspacePayload } from "@/lib/agent/workspace/schema";
import { readWorkspaceBase, WORKSPACE_UNREADABLE_LINE, WorkspaceUnreadableError } from "@/lib/agent/workspace/store";
import { STORED_PAYLOAD_MAX_BYTES, storedJsonBytes } from "@/lib/agent/workspace/storedSize";
import { safeText } from "@/lib/agent/workspace/text";
import { JOB_ID_RE } from "@/lib/jobIdValidator";
import { parseOrNull } from "@/lib/zodParse";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DocWorkspace = Omit<WorkspacePayload, "rev">;
type LiveDocElement = Extract<WorkspaceElement, { type: "LiveDocument" }>;

const EMPTY_DOC_WORKSPACE: DocWorkspace = { variant: 1, version: 3, focusTabId: null, tabs: [] };

export type AgentDocumentMutationResult =
  | {
      ok: true;
      documentId: string;
      tabId: string;
      surfaceId: string;
      workspaceSurfaceId: string;
      docRev: number;
      rev: number;
      receipt: Receipt;
      index: string;
      commentIds?: string[];
      commentId?: string;
      /** Internal predecessor of a comment update, never sent to the model. */
      previousSurfaceId?: string;
    }
  | { ok: false; reason: "invalid"; errors: string[]; index: string }
  | { ok: false; reason: "run_not_live" };

export interface UserDocumentSaveInput {
  documentId: string;
  title?: string;
  content: string;
  expectedDocRev: number;
  expectedSurfaceId: string;
}

export type UserDocumentSaveResult =
  | { ok: true; document: LiveDocumentPayload; surfaceId: string; rev: number }
  | {
      ok: false; reason: "conflict"; currentDocRev: number; currentDocument: LiveDocumentPayload;
      currentSurfaceId: string; currentEarlierIds: string[];
    }
  | { ok: false; reason: "not_found" | "invalid"; message: string };

export type UserCommentActionResult =
  | { ok: true; document: LiveDocumentPayload; surfaceId: string; rev: number; commentId?: string }
  | { ok: false; reason: "not_found" | "invalid"; message: string };

export type ReadLiveDocumentResult =
  | {
      ok: true;
      documentId: string;
      tabId: string;
      surfaceId: string;
      workspaceRev: number;
      index: string;
      document: LiveDocumentPayload;
    }
  | {
      ok: false;
      reason: "not_found" | "ambiguous" | "unreadable";
      message: string;
      available: Array<{ documentId: string; tabId: string; title: string; docRev: number; openCommentCount: number }>;
      workspaceRev: number;
      index: string;
    };

function indexOfBase(base: { payload: DocWorkspace; rev: number } | null): string {
  const parsed = parseWorkspacePayload(base === null ? { ...EMPTY_DOC_WORKSPACE, rev: 0 } : { ...base.payload, rev: base.rev });
  return parsed ? workspaceIndex(parsed) : workspaceIndex({ ...EMPTY_DOC_WORKSPACE, rev: 0 });
}

function receipt(text: string, tabId: string, elementId: string): Receipt {
  const clean = safeText(text, 120);
  return { text: clean || "Updated live document", tabId, elementIds: [elementId] };
}

function findAllLiveDocElements(doc: DocWorkspace | null): Array<{ tabId: string; tabIndex: number; elementIndex: number; element: LiveDocElement }> {
  const out: Array<{ tabId: string; tabIndex: number; elementIndex: number; element: LiveDocElement }> = [];
  if (!doc) return out;
  doc.tabs.forEach((tab, tabIndex) => {
    tab.elements.forEach((el, elementIndex) => {
      if (el.type === "LiveDocument") out.push({ tabId: tab.id, tabIndex, elementIndex, element: el });
    });
  });
  return out;
}

function findLiveDocElement(doc: DocWorkspace | null, documentId: string) {
  return findAllLiveDocElements(doc).find((entry) => entry.element.id === documentId) ?? null;
}

function allTakenIds(doc: DocWorkspace | null): Set<string> {
  const ids = new Set<string>();
  if (!doc) return ids;
  for (const tab of doc.tabs) {
    ids.add(tab.id);
    for (const el of tab.elements) ids.add(el.id);
  }
  return ids;
}

async function lockThread(tx: TransactionSql, threadId: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${WORKSPACE_LOCK_PREFIX} || ${threadId}::uuid::text, 0))`;
}

async function isRunLive(tx: TransactionSql, ctx: ToolCtx, threadId: string): Promise<boolean> {
  const rows = await tx`
    SELECT 1 FROM agent_runs
    WHERE id = ${ctx.runId}::uuid AND thread_id = ${threadId}::uuid AND user_id = ${ctx.userId}::uuid
      AND kind = 'interactive' AND status = 'running'`;
  return rows.length === 1;
}

async function loadDocumentRowTx(
  tx: TransactionSql,
  userId: string,
  threadId: string,
  surfaceId: string,
): Promise<{ document: LiveDocumentPayload; earlierIds: string[] } | null> {
  const refs = await listReferencedRowsTx(tx, userId, threadId, [surfaceId]);
  const row = refs.rows.find((r) => r.id === surfaceId);
  if (!row || row.variant !== 1) return null;
  const document = parseLiveDocumentPayload(row.payload);
  return document ? { document, earlierIds: refs.earlierIds[surfaceId] ?? [] } : null;
}

function liveDocElementMeta(doc: LiveDocumentPayload, surfaceId: string): LiveDocElement {
  return {
    id: doc.documentId,
    type: "LiveDocument",
    title: doc.title,
    surfaceId,
    docRev: doc.docRev,
    openCommentCount: openCommentsCount(doc),
    updatedBy: doc.updatedBy,
    docKind: doc.docKind,
  };
}

function checkPayloadBytes(docPayload: LiveDocumentPayload, workspacePayload: unknown): string | null {
  const docBytes = storedJsonBytes(docPayload);
  if (docBytes > STORED_PAYLOAD_MAX_BYTES) {
    return `document: stored payload is ${docBytes} bytes, over the ${STORED_PAYLOAD_MAX_BYTES} byte cap`;
  }
  const wsBytes = storedJsonBytes(workspacePayload);
  if (wsBytes > STORED_PAYLOAD_MAX_BYTES) {
    return `workspace: stored payload is ${wsBytes} bytes, over the ${STORED_PAYLOAD_MAX_BYTES} byte cap`;
  }
  return null;
}

/**
 * Creates a new live document in the conversation's workspace (its own tab beside the chat).
 */
export async function commitCreateLiveDocument(
  ctx: ToolCtx,
  input: {
    documentId?: string;
    title: string;
    kind?: LiveDocKind;
    content: string;
    jobId?: string;
    comments?: Array<{ quote?: string; body: string }>;
  },
): Promise<AgentDocumentMutationResult> {
  const threadId = ctx.threadId;
  if (threadId === null || !UUID_RE.test(threadId) || !UUID_RE.test(ctx.runId) || !UUID_RE.test(ctx.userId)) {
    return { ok: false, reason: "run_not_live" };
  }

  return withUserSql(ctx.userId, async (tx): Promise<AgentDocumentMutationResult> => {
    await lockThread(tx, threadId);
    if (!(await isRunLive(tx, ctx, threadId))) return { ok: false, reason: "run_not_live" };

    let base: Awaited<ReturnType<typeof readWorkspaceBase>>;
    try {
      base = await readWorkspaceBase(tx, ctx.userId, threadId);
    } catch (e) {
      if (e instanceof WorkspaceUnreadableError) {
        return { ok: false, reason: "invalid", errors: [WORKSPACE_UNREADABLE_LINE], index: WORKSPACE_UNREADABLE_LINE };
      }
      throw e;
    }

    const baseDoc = base?.payload ?? EMPTY_DOC_WORKSPACE;
    const errors: string[] = [];

    if (baseDoc.tabs.length >= WORKSPACE_LIMITS.tabs) {
      errors.push(`workspace already has ${WORKSPACE_LIMITS.tabs} tabs; remove a tab with edit_workspace before creating a new live document`);
    }

    const title = cleanDocumentTitle(input.title);
    if (!title) errors.push("title: must not be blank");
    const titleErr = validateDocumentText(input.title, "title");
    if (titleErr) errors.push(titleErr);

    const contentErr = validateDocumentText(input.content, "content");
    if (contentErr) errors.push(contentErr);
    if (input.content.trim() === "") errors.push("content: must not be blank");
    if (input.content.length > LIVE_DOC_LIMITS.contentMaxChars) {
      errors.push(`content: must be at most ${LIVE_DOC_LIMITS.contentMaxChars} characters`);
    }

    const docKind: LiveDocKind = input.kind && (LIVE_DOC_KINDS as readonly string[]).includes(input.kind) ? input.kind : "resume";
    if (input.jobId !== undefined && !JOB_ID_RE.test(input.jobId)) {
      errors.push("jobId: invalid job id");
    }

    const taken = allTakenIds(baseDoc);
    let documentId: string;
    if (input.documentId !== undefined && input.documentId.trim() !== "") {
      const parsedSlug = SlugSchema.safeParse(input.documentId.trim());
      if (!parsedSlug.success) {
        errors.push(`documentId: ${parsedSlug.error.issues[0]?.message ?? "invalid slug"}`);
        documentId = "doc";
      } else if (taken.has(parsedSlug.data)) {
        errors.push(`documentId: "${parsedSlug.data}" is already used in the workspace; pick another id or use update_live_document`);
        documentId = parsedSlug.data;
      } else {
        documentId = parsedSlug.data;
      }
    } else {
      documentId = slugifyDocumentId(title || "resume", taken, docKind === "resume" ? "resume-draft" : "live-doc");
    }

    const now = new Date().toISOString();
    const initialComments: LiveDocumentComment[] = [];
    for (const [i, rawComment] of (input.comments ?? []).entries()) {
      if (initialComments.length >= LIVE_DOC_LIMITS.commentsMax) {
        errors.push(`comments: at most ${LIVE_DOC_LIMITS.commentsMax} comments`);
        break;
      }
      const body = rawComment.body.trim();
      if (!body) {
        errors.push(`comments.${i}.body: must not be blank`);
        continue;
      }
      if (body.length > LIVE_DOC_LIMITS.commentBodyMax) {
        errors.push(`comments.${i}.body: exceeds ${LIVE_DOC_LIMITS.commentBodyMax} characters`);
        continue;
      }
      const bodyErr = validateDocumentText(body, `comments.${i}.body`);
      if (bodyErr) {
        errors.push(bodyErr);
        continue;
      }
      let quote: string | undefined;
      if (rawComment.quote !== undefined && rawComment.quote.trim() !== "") {
        quote = rawComment.quote.trim();
        if (quote.length > LIVE_DOC_LIMITS.quoteMax) {
          errors.push(`comments.${i}.quote: exceeds ${LIVE_DOC_LIMITS.quoteMax} characters`);
          continue;
        }
        const quoteErr = validateDocumentText(quote, `comments.${i}.quote`);
        if (quoteErr) {
          errors.push(quoteErr);
          continue;
        }
      }
      initialComments.push({
        id: nextCommentId(initialComments),
        author: "agent",
        ...(quote ? { quote } : {}),
        body,
        status: "open",
        replies: [],
        createdAt: now,
      });
    }

    if (errors.length > 0) {
      return { ok: false, reason: "invalid", errors, index: indexOfBase(base) };
    }

    const takenWithDoc = new Set([...taken, documentId]);
    const tabId = slugifyDocumentId(`${documentId}-tab`, takenWithDoc, "doc-tab");
    const tabLabel = tabLabelForDocument(title);

    const docPayload = parseLiveDocumentPayload({
      version: LIVE_DOCUMENT_VERSION,
      kind: "live_document",
      documentId,
      docKind,
      title,
      content: input.content,
      docRev: 1,
      updatedBy: "agent",
      updatedAt: now,
      changeSummary: "Initial draft",
      ...(input.jobId ? { jobId: input.jobId } : {}),
      comments: initialComments,
    });
    if (!docPayload) {
      return { ok: false, reason: "invalid", errors: ["document: failed schema validation"], index: indexOfBase(base) };
    }

    const rev = (base?.rev ?? 0) + 1;
    const probeWorkspace = {
      ...baseDoc,
      rev,
      focusTabId: tabId,
      tabs: [
        ...baseDoc.tabs,
        {
          id: tabId,
          label: tabLabel,
          elements: [liveDocElementMeta(docPayload, "00000000-0000-4000-8000-000000000000")],
        },
      ],
    };
    const byteErr = checkPayloadBytes(docPayload, probeWorkspace);
    if (byteErr) return { ok: false, reason: "invalid", errors: [byteErr], index: indexOfBase(base) };

    const docSurfaceId = await saveSurface(tx, {
      threadId,
      runId: ctx.runId,
      variant: 1,
      payload: docPayload,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: null,
      rerenderOf: null,
      model: ctx.modelId ?? null,
      latencyMs: null,
      outputTokens: null,
    });

    const nextWorkspace = parseWorkspacePayload({
      ...baseDoc,
      rev,
      focusTabId: tabId,
      tabs: [
        ...baseDoc.tabs,
        {
          id: tabId,
          label: tabLabel,
          elements: [liveDocElementMeta(docPayload, docSurfaceId)],
        },
      ],
    });
    if (!nextWorkspace) throw new Error("live-document: updated workspace failed schema validation");

    const workspaceSurfaceId = await saveSurface(tx, {
      threadId,
      runId: ctx.runId,
      variant: 1,
      payload: nextWorkspace,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: base?.headId ?? null,
      rerenderOf: null,
      model: ctx.modelId ?? null,
      latencyMs: null,
      outputTokens: null,
    });

    return {
      ok: true,
      documentId,
      tabId,
      surfaceId: docSurfaceId,
      workspaceSurfaceId,
      docRev: 1,
      rev,
      receipt: receipt(`Created live document ${title}`, tabId, documentId),
      index: workspaceIndex(nextWorkspace),
      commentIds: initialComments.map((c) => c.id),
    };
  });
}

/**
 * Reads a live document from the thread's workspace. When `documentId` is omitted and the
 * workspace holds exactly one live document, returns that document.
 */
export async function readLiveDocumentForThread(
  userId: string,
  threadId: string,
  documentId?: string,
): Promise<ReadLiveDocumentResult> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId)) {
    return {
      ok: false,
      reason: "not_found",
      message: "No live document exists in this conversation yet.",
      available: [],
      workspaceRev: 0,
      index: workspaceIndex({ ...EMPTY_DOC_WORKSPACE, rev: 0 }),
    };
  }

  return withUserSql(userId, async (tx): Promise<ReadLiveDocumentResult> => {
    let base: Awaited<ReturnType<typeof readWorkspaceBase>>;
    try {
      base = await readWorkspaceBase(tx, userId, threadId);
    } catch (e) {
      if (e instanceof WorkspaceUnreadableError) {
        return {
          ok: false,
          reason: "unreadable",
          message: WORKSPACE_UNREADABLE_LINE,
          available: [],
          workspaceRev: 0,
          index: WORKSPACE_UNREADABLE_LINE,
        };
      }
      throw e;
    }

    const baseDoc = base?.payload ?? EMPTY_DOC_WORKSPACE;
    const workspaceRev = base?.rev ?? 0;
    const index = indexOfBase(base);
    const all = findAllLiveDocElements(baseDoc);
    const available = all.map((entry) => ({
      documentId: entry.element.id,
      tabId: entry.tabId,
      title: entry.element.title,
      docRev: entry.element.docRev,
      openCommentCount: entry.element.openCommentCount,
    }));

    let target = documentId ? all.find((e) => e.element.id === documentId) ?? null : null;
    if (!documentId) {
      if (all.length === 1) target = all[0];
      else if (all.length === 0) {
        return {
          ok: false,
          reason: "not_found",
          message: "No live document exists in this conversation yet. Use create_live_document to create one.",
          available,
          workspaceRev,
          index,
        };
      } else {
        return {
          ok: false,
          reason: "ambiguous",
          message: `There are ${all.length} live documents in this workspace. Specify documentId.`,
          available,
          workspaceRev,
          index,
        };
      }
    }

    if (!target) {
      return {
        ok: false,
        reason: "not_found",
        message: `No live document with id "${documentId}" was found in this workspace.`,
        available,
        workspaceRev,
        index,
      };
    }

    const row = await loadDocumentRowTx(tx, userId, threadId, target.element.surfaceId);
    if (!row || row.document.documentId !== target.element.id) {
      return {
        ok: false,
        reason: "unreadable",
        message: `Live document "${target.element.id}" could not be loaded.`,
        available,
        workspaceRev,
        index,
      };
    }

    return {
      ok: true,
      documentId: target.element.id,
      tabId: target.tabId,
      surfaceId: target.element.surfaceId,
      workspaceRev,
      index,
      document: row.document,
    };
  });
}

function replaceElementInWorkspace(
  baseDoc: DocWorkspace,
  found: { tabIndex: number; elementIndex: number; tabId: string },
  nextElement: LiveDocElement,
  nextTabLabel?: string,
): DocWorkspace {
  return {
    ...baseDoc,
    focusTabId: found.tabId,
    tabs: baseDoc.tabs.map((tab, ti) => {
      if (ti !== found.tabIndex) return tab;
      return {
        ...tab,
        ...(nextTabLabel && tab.elements.length === 1 ? { label: nextTabLabel } : {}),
        elements: tab.elements.map((el, ei) => (ei === found.elementIndex ? nextElement : el)),
      };
    }),
  };
}

/**
 * Updates an existing live document's content, title, and/or resolves comments (called by agent).
 */
export async function commitUpdateLiveDocumentByAgent(
  ctx: ToolCtx,
  input: {
    documentId: string;
    title?: string;
    content?: string;
    edits?: DocumentEdit[];
    summary?: string;
    resolveCommentIds?: string[];
  },
  expected: LiveDocumentRevision | undefined,
): Promise<AgentDocumentMutationResult> {
  const threadId = ctx.threadId;
  if (threadId === null || !UUID_RE.test(threadId) || !UUID_RE.test(ctx.runId) || !UUID_RE.test(ctx.userId)) {
    return { ok: false, reason: "run_not_live" };
  }

  return withUserSql(ctx.userId, async (tx): Promise<AgentDocumentMutationResult> => {
    await lockThread(tx, threadId);
    if (!(await isRunLive(tx, ctx, threadId))) return { ok: false, reason: "run_not_live" };

    let base: Awaited<ReturnType<typeof readWorkspaceBase>>;
    try {
      base = await readWorkspaceBase(tx, ctx.userId, threadId);
    } catch (e) {
      if (e instanceof WorkspaceUnreadableError) {
        return { ok: false, reason: "invalid", errors: [WORKSPACE_UNREADABLE_LINE], index: WORKSPACE_UNREADABLE_LINE };
      }
      throw e;
    }

    const baseDoc = base?.payload ?? EMPTY_DOC_WORKSPACE;
    const found = findLiveDocElement(baseDoc, input.documentId);
    if (!found) {
      return {
        ok: false,
        reason: "invalid",
        errors: [`documentId: no live document "${input.documentId}" in this workspace`],
        index: indexOfBase(base),
      };
    }

    const current = (await loadDocumentRowTx(tx, ctx.userId, threadId, found.element.surfaceId))?.document;
    if (!current || current.documentId !== input.documentId) {
      return {
        ok: false,
        reason: "invalid",
        errors: [`documentId: live document "${input.documentId}" could not be read`],
        index: indexOfBase(base),
      };
    }

    // Check under the thread lock, against the same version we would write.
    // A read before grabbing the lock alone cannot protect a human edit.
    if (!expected || current.docRev !== expected.docRev || found.element.surfaceId !== expected.surfaceId) {
      return {
        ok: false,
        reason: "invalid",
        errors: ["Call read_live_document to review the latest revision before editing this document."],
        index: indexOfBase(base),
      };
    }
    const errors: string[] = [];
    if (input.content !== undefined && input.edits !== undefined) {
      errors.push("provide either content or edits, not both");
    }
    if (
      input.content === undefined &&
      input.edits === undefined &&
      input.title === undefined &&
      (!input.resolveCommentIds || input.resolveCommentIds.length === 0)
    ) {
      errors.push("provide at least one of content, edits, title, or resolveCommentIds");
    }

    let nextTitle = current.title;
    if (input.title !== undefined) {
      const titleErr = validateDocumentText(input.title, "title");
      if (titleErr) errors.push(titleErr);
      const cleaned = cleanDocumentTitle(input.title);
      if (!cleaned) errors.push("title: must not be blank");
      else nextTitle = cleaned;
    }

    let nextContent = current.content;
    if (input.content !== undefined) {
      const contentErr = validateDocumentText(input.content, "content");
      if (contentErr) errors.push(contentErr);
      if (input.content.trim() === "") errors.push("content: must not be blank");
      if (input.content.length > LIVE_DOC_LIMITS.contentMaxChars) {
        errors.push(`content: must be at most ${LIVE_DOC_LIMITS.contentMaxChars} characters`);
      }
      nextContent = input.content;
    } else if (input.edits !== undefined) {
      if (input.edits.length === 0 || input.edits.length > LIVE_DOC_LIMITS.editsPerCall) {
        errors.push(`edits: provide between 1 and ${LIVE_DOC_LIMITS.editsPerCall} edits`);
      } else {
        const applied = applyDocumentEdits(current.content, input.edits);
        if (!applied.ok) errors.push(...applied.errors);
        else nextContent = applied.content;
      }
    }

    let summary: string | undefined;
    if (input.summary !== undefined && input.summary.trim() !== "") {
      const sumErr = validateDocumentText(input.summary, "summary");
      if (sumErr) errors.push(sumErr);
      else summary = safeText(input.summary, LIVE_DOC_LIMITS.summaryMax) || undefined;
    }

    const now = new Date().toISOString();
    const resolveSet = new Set(input.resolveCommentIds ?? []);
    const existingCommentIds = new Set(current.comments.map((c) => c.id));
    for (const cid of resolveSet) {
      if (!existingCommentIds.has(cid)) errors.push(`resolveCommentIds: unknown comment "${cid}"`);
    }

    if (errors.length > 0) {
      return { ok: false, reason: "invalid", errors, index: indexOfBase(base) };
    }

    const nextComments = current.comments.map((c): LiveDocumentComment =>
      resolveSet.has(c.id) && c.status !== "resolved"
        ? { ...c, status: "resolved", resolvedAt: now, resolvedBy: "agent" }
        : c,
    );

    const nextDoc = parseLiveDocumentPayload({
      ...current,
      title: nextTitle,
      content: nextContent,
      docRev: current.docRev + 1,
      updatedBy: "agent",
      updatedAt: now,
      changeSummary: summary ?? (input.edits ? "Applied targeted edits" : input.content ? "Updated document" : "Updated metadata"),
      comments: nextComments,
    });
    if (!nextDoc) {
      return { ok: false, reason: "invalid", errors: ["document: updated document failed validation"], index: indexOfBase(base) };
    }

    const rev = (base?.rev ?? 0) + 1;
    const probeWs = {
      ...replaceElementInWorkspace(
        baseDoc,
        found,
        liveDocElementMeta(nextDoc, "00000000-0000-4000-8000-000000000000"),
        nextTitle !== current.title ? tabLabelForDocument(nextTitle) : undefined,
      ),
      rev,
    };
    const byteErr = checkPayloadBytes(nextDoc, probeWs);
    if (byteErr) return { ok: false, reason: "invalid", errors: [byteErr], index: indexOfBase(base) };

    const docSurfaceId = await saveSurface(tx, {
      threadId,
      runId: ctx.runId,
      variant: 1,
      payload: nextDoc,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: found.element.surfaceId,
      rerenderOf: null,
      model: ctx.modelId ?? null,
      latencyMs: null,
      outputTokens: null,
    });

    const nextWorkspace = parseWorkspacePayload({
      ...replaceElementInWorkspace(
        baseDoc,
        found,
        liveDocElementMeta(nextDoc, docSurfaceId),
        nextTitle !== current.title ? tabLabelForDocument(nextTitle) : undefined,
      ),
      rev,
    });
    if (!nextWorkspace) throw new Error("live-document: updated workspace failed schema validation");

    const workspaceSurfaceId = await saveSurface(tx, {
      threadId,
      runId: ctx.runId,
      variant: 1,
      payload: nextWorkspace,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: base?.headId ?? null,
      rerenderOf: null,
      model: ctx.modelId ?? null,
      latencyMs: null,
      outputTokens: null,
    });

    return {
      ok: true,
      documentId: nextDoc.documentId,
      tabId: found.tabId,
      surfaceId: docSurfaceId,
      workspaceSurfaceId,
      docRev: nextDoc.docRev,
      rev,
      receipt: receipt(`Updated ${nextDoc.title}`, found.tabId, nextDoc.documentId),
      index: workspaceIndex(nextWorkspace),
    };
  });
}

export type CommentOpInput =
  | { action: "add"; quote?: string; body: string }
  | { action: "reply"; commentId: string; body: string }
  | { action: "resolve"; commentId: string; body?: string }
  | { action: "reopen"; commentId: string }
  | { action: "delete"; commentId: string };

function applyCommentOp(
  current: LiveDocumentPayload,
  op: CommentOpInput,
  author: LiveDocAuthor,
  now: string,
): { ok: true; comments: LiveDocumentComment[]; commentId: string; summary: string } | { ok: false; error: string } {
  if (op.action === "add") {
    if (current.comments.length >= LIVE_DOC_LIMITS.commentsMax) {
      return { ok: false, error: `This document already has ${LIVE_DOC_LIMITS.commentsMax} comments.` };
    }
    const body = op.body.trim();
    if (!body) return { ok: false, error: "Comment body must not be blank." };
    if (body.length > LIVE_DOC_LIMITS.commentBodyMax) {
      return { ok: false, error: `Comment must be at most ${LIVE_DOC_LIMITS.commentBodyMax} characters.` };
    }
    const bodyErr = validateDocumentText(body, "body");
    if (bodyErr) return { ok: false, error: bodyErr };
    let quote: string | undefined;
    if (op.quote !== undefined && op.quote.trim() !== "") {
      quote = op.quote.trim();
      if (quote.length > LIVE_DOC_LIMITS.quoteMax) {
        return { ok: false, error: `Quote must be at most ${LIVE_DOC_LIMITS.quoteMax} characters.` };
      }
      const qErr = validateDocumentText(quote, "quote");
      if (qErr) return { ok: false, error: qErr };
    }
    const id = nextCommentId(current.comments);
    const comment: LiveDocumentComment = {
      id,
      author,
      ...(quote ? { quote } : {}),
      body,
      status: "open",
      replies: [],
      createdAt: now,
    };
    return { ok: true, comments: [...current.comments, comment], commentId: id, summary: `Added comment ${id}` };
  }

  const idx = current.comments.findIndex((c) => c.id === op.commentId);
  if (idx < 0) return { ok: false, error: `No comment with id "${op.commentId}" exists on this document.` };
  const target = current.comments[idx];

  if (op.action === "reply") {
    if (target.replies.length >= LIVE_DOC_LIMITS.repliesPerCommentMax) {
      return { ok: false, error: `Comment ${target.id} already has ${LIVE_DOC_LIMITS.repliesPerCommentMax} replies.` };
    }
    const body = op.body.trim();
    if (!body) return { ok: false, error: "Reply must not be blank." };
    if (body.length > LIVE_DOC_LIMITS.commentBodyMax) {
      return { ok: false, error: `Reply must be at most ${LIVE_DOC_LIMITS.commentBodyMax} characters.` };
    }
    const bodyErr = validateDocumentText(body, "body");
    if (bodyErr) return { ok: false, error: bodyErr };
    const reply = { id: nextReplyId(target.replies), author, body, createdAt: now };
    const next = current.comments.map((c, i) => (i === idx ? { ...c, replies: [...c.replies, reply] } : c));
    return { ok: true, comments: next, commentId: target.id, summary: `Replied to comment ${target.id}` };
  }

  if (op.action === "resolve") {
    let replies = target.replies;
    if (op.body !== undefined && op.body.trim() !== "") {
      const body = op.body.trim();
      if (body.length > LIVE_DOC_LIMITS.commentBodyMax) {
        return { ok: false, error: `Reply must be at most ${LIVE_DOC_LIMITS.commentBodyMax} characters.` };
      }
      const bodyErr = validateDocumentText(body, "body");
      if (bodyErr) return { ok: false, error: bodyErr };
      if (replies.length < LIVE_DOC_LIMITS.repliesPerCommentMax) {
        replies = [...replies, { id: nextReplyId(replies), author, body, createdAt: now }];
      }
    }
    const next = current.comments.map((c, i) =>
      i === idx ? { ...c, status: "resolved" as const, resolvedAt: now, resolvedBy: author, replies } : c,
    );
    return { ok: true, comments: next, commentId: target.id, summary: `Resolved comment ${target.id}` };
  }

  if (op.action === "reopen") {
    const next = current.comments.map((c, i) => {
      if (i !== idx) return c;
      const { resolvedAt: _a, resolvedBy: _b, ...rest } = c;
      return { ...rest, status: "open" as const };
    });
    return { ok: true, comments: next, commentId: target.id, summary: `Reopened comment ${target.id}` };
  }

  // delete (user-only in practice)
  const next = current.comments.filter((c) => c.id !== op.commentId);
  return { ok: true, comments: next, commentId: target.id, summary: `Removed comment ${target.id}` };
}

/**
 * Adds, replies to, resolves, or reopens a comment on a live document (called by agent).
 */
export async function commitCommentLiveDocumentByAgent(
  ctx: ToolCtx,
  input: { documentId: string } & Exclude<CommentOpInput, { action: "delete" }>,
  expected: LiveDocumentRevision | undefined,
): Promise<AgentDocumentMutationResult> {
  const threadId = ctx.threadId;
  if (threadId === null || !UUID_RE.test(threadId) || !UUID_RE.test(ctx.runId) || !UUID_RE.test(ctx.userId)) {
    return { ok: false, reason: "run_not_live" };
  }

  return withUserSql(ctx.userId, async (tx): Promise<AgentDocumentMutationResult> => {
    await lockThread(tx, threadId);
    if (!(await isRunLive(tx, ctx, threadId))) return { ok: false, reason: "run_not_live" };

    let base: Awaited<ReturnType<typeof readWorkspaceBase>>;
    try {
      base = await readWorkspaceBase(tx, ctx.userId, threadId);
    } catch (e) {
      if (e instanceof WorkspaceUnreadableError) {
        return { ok: false, reason: "invalid", errors: [WORKSPACE_UNREADABLE_LINE], index: WORKSPACE_UNREADABLE_LINE };
      }
      throw e;
    }

    const baseDoc = base?.payload ?? EMPTY_DOC_WORKSPACE;
    const found = findLiveDocElement(baseDoc, input.documentId);
    if (!found) {
      return {
        ok: false,
        reason: "invalid",
        errors: [`documentId: no live document "${input.documentId}" in this workspace`],
        index: indexOfBase(base),
      };
    }

    const row = await loadDocumentRowTx(tx, ctx.userId, threadId, found.element.surfaceId);
    if (!row || row.document.documentId !== input.documentId) {
      return {
        ok: false,
        reason: "invalid",
        errors: [`documentId: live document "${input.documentId}" could not be read`],
        index: indexOfBase(base),
      };
    }

    // A deleted comment's id can be reused. A thread or quote must refer to
    // the revision the assistant read. A general note can follow ordinary
    // edits, but not a different document created with the same slug.
    const current = row.document;
    const exact = expected?.surfaceId === found.element.surfaceId && expected.docRev === current.docRev;
    const general = input.action === "add" && !input.quote;
    if (!exact && (!general || (expected && !row.earlierIds.includes(expected.surfaceId)))) {
      return {
        ok: false, reason: "invalid",
        errors: ["Call read_live_document to review the latest comments before commenting."],
        index: indexOfBase(base),
      };
    }
    const now = new Date().toISOString();
    const applied = applyCommentOp(current, input, "agent", now);
    if (!applied.ok) return { ok: false, reason: "invalid", errors: [applied.error], index: indexOfBase(base) };

    const nextDoc = parseLiveDocumentPayload({
      ...current,
      docRev: current.docRev + 1,
      updatedBy: "agent",
      updatedAt: now,
      changeSummary: applied.summary,
      comments: applied.comments,
    });
    if (!nextDoc) {
      return { ok: false, reason: "invalid", errors: ["document: comment update failed validation"], index: indexOfBase(base) };
    }

    const rev = (base?.rev ?? 0) + 1;
    const probeWs = {
      ...replaceElementInWorkspace(baseDoc, found, liveDocElementMeta(nextDoc, "00000000-0000-4000-8000-000000000000")),
      rev,
    };
    const byteErr = checkPayloadBytes(nextDoc, probeWs);
    if (byteErr) return { ok: false, reason: "invalid", errors: [byteErr], index: indexOfBase(base) };

    const docSurfaceId = await saveSurface(tx, {
      threadId,
      runId: ctx.runId,
      variant: 1,
      payload: nextDoc,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: found.element.surfaceId,
      rerenderOf: null,
      model: ctx.modelId ?? null,
      latencyMs: null,
      outputTokens: null,
    });

    const nextWorkspace = parseWorkspacePayload({
      ...replaceElementInWorkspace(baseDoc, found, liveDocElementMeta(nextDoc, docSurfaceId)),
      rev,
    });
    if (!nextWorkspace) throw new Error("live-document: updated workspace failed schema validation");

    const workspaceSurfaceId = await saveSurface(tx, {
      threadId,
      runId: ctx.runId,
      variant: 1,
      payload: nextWorkspace,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: base?.headId ?? null,
      rerenderOf: null,
      model: ctx.modelId ?? null,
      latencyMs: null,
      outputTokens: null,
    });

    const receiptVerb =
      input.action === "add"
        ? "Commented on"
        : input.action === "reply"
          ? "Replied on"
          : input.action === "resolve"
            ? "Resolved comment on"
            : "Reopened comment on";

    return {
      ok: true,
      documentId: nextDoc.documentId,
      tabId: found.tabId,
      surfaceId: docSurfaceId,
      workspaceSurfaceId,
      docRev: nextDoc.docRev,
      rev,
      commentId: applied.commentId,
      previousSurfaceId: found.element.surfaceId,
      receipt: receipt(`${receiptVerb} ${nextDoc.title}`, found.tabId, nextDoc.documentId),
      index: workspaceIndex(nextWorkspace),
    };
  });
}

/**
 * Direct human edit to a live document's title/content from the Workspace Pane.
 * Slugs and revision numbers can recur after removing a tab. Even an explicit overwrite
 * must name the exact surface the user saw.
 */
export async function updateLiveDocumentByUser(
  userId: string,
  threadId: string,
  input: UserDocumentSaveInput,
): Promise<UserDocumentSaveResult> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId)) {
    return { ok: false, reason: "not_found", message: "Conversation not found." };
  }

  return withUserSql(userId, async (tx): Promise<UserDocumentSaveResult> => {
    await lockThread(tx, threadId);
    const base = await readWorkspaceBase(tx, userId, threadId);
    const baseDoc = base?.payload ?? null;
    const found = findLiveDocElement(baseDoc, input.documentId);
    if (!baseDoc || !found) {
      return { ok: false, reason: "not_found", message: "That live document is no longer in this workspace." };
    }

    const row = await loadDocumentRowTx(tx, userId, threadId, found.element.surfaceId);
    if (!row || row.document.documentId !== input.documentId) {
      return { ok: false, reason: "not_found", message: "That live document could not be loaded." };
    }

    const { document: current } = row;
    if (current.docRev !== input.expectedDocRev || found.element.surfaceId !== input.expectedSurfaceId) {
      return {
        ok: false, reason: "conflict", currentDocRev: current.docRev, currentDocument: current,
        currentSurfaceId: found.element.surfaceId, currentEarlierIds: row.earlierIds.slice(0, LIVE_DOC_LIMITS.versionsMax),
      };
    }

    const contentErr = validateDocumentText(input.content, "content");
    if (contentErr) return { ok: false, reason: "invalid", message: contentErr };
    if (input.content.trim() === "") return { ok: false, reason: "invalid", message: "Document content cannot be empty." };
    if (input.content.length > LIVE_DOC_LIMITS.contentMaxChars) {
      return { ok: false, reason: "invalid", message: `Document must be at most ${LIVE_DOC_LIMITS.contentMaxChars} characters.` };
    }

    let nextTitle = current.title;
    if (input.title !== undefined) {
      const titleErr = validateDocumentText(input.title, "title");
      if (titleErr) return { ok: false, reason: "invalid", message: titleErr };
      const cleaned = cleanDocumentTitle(input.title);
      if (!cleaned) return { ok: false, reason: "invalid", message: "Document title cannot be blank." };
      nextTitle = cleaned;
    }

    const now = new Date().toISOString();
    const nextDoc = parseLiveDocumentPayload({
      ...current,
      title: nextTitle,
      content: input.content,
      docRev: current.docRev + 1,
      updatedBy: "user",
      updatedAt: now,
      changeSummary: "Direct edit",
    });
    if (!nextDoc) return { ok: false, reason: "invalid", message: "Document could not be validated." };

    const rev = (base?.rev ?? 0) + 1;
    const probeWs = {
      ...replaceElementInWorkspace(
        baseDoc,
        found,
        liveDocElementMeta(nextDoc, "00000000-0000-4000-8000-000000000000"),
        nextTitle !== current.title ? tabLabelForDocument(nextTitle) : undefined,
      ),
      rev,
    };
    const byteErr = checkPayloadBytes(nextDoc, probeWs);
    if (byteErr) return { ok: false, reason: "invalid", message: byteErr };

    const docSurfaceId = await saveSurface(tx, {
      threadId,
      runId: null,
      variant: 1,
      payload: nextDoc,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: found.element.surfaceId,
      rerenderOf: null,
      model: null,
      latencyMs: null,
      outputTokens: null,
    });

    const nextWorkspace = parseWorkspacePayload({
      ...replaceElementInWorkspace(
        baseDoc,
        found,
        liveDocElementMeta(nextDoc, docSurfaceId),
        nextTitle !== current.title ? tabLabelForDocument(nextTitle) : undefined,
      ),
      rev,
    });
    if (!nextWorkspace) throw new Error("live-document: user edit workspace failed schema validation");

    await saveSurface(tx, {
      threadId,
      runId: null,
      variant: 1,
      payload: nextWorkspace,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: base?.headId ?? null,
      rerenderOf: null,
      model: null,
      latencyMs: null,
      outputTokens: null,
    });

    return { ok: true, document: nextDoc, surfaceId: docSurfaceId, rev };
  });
}

/**
 * Human comment action (add, reply, resolve, reopen, delete) on a live document.
 */
export async function commentLiveDocumentByUser(
  userId: string,
  threadId: string,
  input: { documentId: string; expectedSurfaceId: string } & CommentOpInput,
): Promise<UserCommentActionResult> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId)) {
    return { ok: false, reason: "not_found", message: "Conversation not found." };
  }

  return withUserSql(userId, async (tx): Promise<UserCommentActionResult> => {
    await lockThread(tx, threadId);
    const base = await readWorkspaceBase(tx, userId, threadId);
    const baseDoc = base?.payload ?? null;
    const found = findLiveDocElement(baseDoc, input.documentId);
    if (!baseDoc || !found) {
      return { ok: false, reason: "not_found", message: "That live document is no longer in this workspace." };
    }

    if (input.expectedSurfaceId !== found.element.surfaceId) {
      return { ok: false, reason: "invalid", message: "The document changed. Review the latest version before commenting." };
    }
    const current = (await loadDocumentRowTx(tx, userId, threadId, found.element.surfaceId))?.document;
    if (!current || current.documentId !== input.documentId) {
      return { ok: false, reason: "not_found", message: "That live document could not be loaded." };
    }

    const now = new Date().toISOString();
    const applied = applyCommentOp(current, input, "user", now);
    if (!applied.ok) return { ok: false, reason: "invalid", message: applied.error };

    const nextDoc = parseLiveDocumentPayload({
      ...current,
      docRev: current.docRev + 1,
      updatedBy: "user",
      updatedAt: now,
      changeSummary: applied.summary,
      comments: applied.comments,
    });
    if (!nextDoc) return { ok: false, reason: "invalid", message: "Comment could not be saved." };

    const rev = (base?.rev ?? 0) + 1;
    const probeWs = {
      ...replaceElementInWorkspace(baseDoc, found, liveDocElementMeta(nextDoc, "00000000-0000-4000-8000-000000000000")),
      rev,
    };
    const byteErr = checkPayloadBytes(nextDoc, probeWs);
    if (byteErr) return { ok: false, reason: "invalid", message: byteErr };

    const docSurfaceId = await saveSurface(tx, {
      threadId,
      runId: null,
      variant: 1,
      payload: nextDoc,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: found.element.surfaceId,
      rerenderOf: null,
      model: null,
      latencyMs: null,
      outputTokens: null,
    });

    const nextWorkspace = parseWorkspacePayload({
      ...replaceElementInWorkspace(baseDoc, found, liveDocElementMeta(nextDoc, docSurfaceId)),
      rev,
    });
    if (!nextWorkspace) throw new Error("live-document: user comment workspace failed schema validation");

    await saveSurface(tx, {
      threadId,
      runId: null,
      variant: 1,
      payload: nextWorkspace,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: base?.headId ?? null,
      rerenderOf: null,
      model: null,
      latencyMs: null,
      outputTokens: null,
    });

    return { ok: true, document: nextDoc, surfaceId: docSurfaceId, rev, commentId: applied.commentId };
  });
}

const versionRowSchema = z.object({ id: z.string(), payload: z.unknown() });

/**
 * Lists up to LIVE_DOC_LIMITS.versionsMax revisions of a live document, newest first,
 * by walking its `supersedes` chain inside the caller's user and thread scope.
 */
export async function listLiveDocumentVersions(
  userId: string,
  threadId: string,
  documentId: string,
): Promise<LiveDocumentVersionSummary[]> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId)) return [];
  return withUserSql(userId, async (tx) => {
    const base = await readWorkspaceBase(tx, userId, threadId);
    const found = findLiveDocElement(base?.payload ?? null, documentId);
    if (!found) return [];
    const rows = await tx`
      WITH RECURSIVE chain (id, supersedes, depth) AS (
        SELECT s.id, s.supersedes, 1
        FROM agent_surfaces s
        WHERE s.id = ${found.element.surfaceId}::uuid
          AND s.user_id = ${userId}::uuid
          AND s.thread_id = ${threadId}::uuid
        UNION ALL
        SELECT p.id, p.supersedes, c.depth + 1
        FROM agent_surfaces p
        JOIN chain c ON p.id = c.supersedes
        WHERE p.user_id = ${userId}::uuid
          AND p.thread_id = ${threadId}::uuid
          AND c.depth < ${LIVE_DOC_LIMITS.versionsMax}
      )
      SELECT a.id, a.payload
      FROM chain c
      JOIN agent_surfaces a ON a.id = c.id
      WHERE a.user_id = ${userId}::uuid AND a.thread_id = ${threadId}::uuid
      ORDER BY c.depth ASC`;

    const out: LiveDocumentVersionSummary[] = [];
    for (const raw of rows) {
      const row = parseOrNull(versionRowSchema, raw);
      const doc = row ? parseLiveDocumentPayload(row.payload) : null;
      if (!row || !doc) continue;
      const firstLines = doc.content
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(" · ");
      out.push({
        surfaceId: row.id,
        docRev: doc.docRev,
        title: doc.title,
        updatedBy: doc.updatedBy,
        updatedAt: doc.updatedAt,
        changeSummary: doc.changeSummary,
        openCommentCount: openCommentsCount(doc),
        contentPreview: safeText(firstLines, 140),
        content: doc.content,
      });
    }
    return out;
  });
}

/**
 * Restores an earlier revision's title & content as a new forward revision (never rewriting history).
 * Keeps current comments so active review discussions are not lost.
 */
export async function restoreLiveDocumentVersionByUser(
  userId: string,
  threadId: string,
  documentId: string,
  targetSurfaceId: string,
  expectedSurfaceId: string,
): Promise<UserDocumentSaveResult> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(threadId) || !UUID_RE.test(targetSurfaceId)) {
    return { ok: false, reason: "not_found", message: "Version not found." };
  }

  return withUserSql(userId, async (tx): Promise<UserDocumentSaveResult> => {
    await lockThread(tx, threadId);
    const base = await readWorkspaceBase(tx, userId, threadId);
    const baseDoc = base?.payload ?? null;
    const found = findLiveDocElement(baseDoc, documentId);
    if (!baseDoc || !found) {
      return { ok: false, reason: "not_found", message: "That live document is no longer in this workspace." };
    }

    const row = await loadDocumentRowTx(tx, userId, threadId, found.element.surfaceId);
    if (expectedSurfaceId !== found.element.surfaceId || !row?.earlierIds.includes(targetSurfaceId)) {
      return { ok: false, reason: "invalid", message: "The document changed. Review the latest history before restoring." };
    }
    const current = row.document;
    const target = (await loadDocumentRowTx(tx, userId, threadId, targetSurfaceId))?.document;
    if (!target || current.documentId !== documentId || target.documentId !== documentId) {
      return { ok: false, reason: "not_found", message: "That version could not be restored." };
    }

    const now = new Date().toISOString();
    const nextDoc = parseLiveDocumentPayload({
      ...current,
      title: target.title,
      content: target.content,
      docRev: current.docRev + 1,
      updatedBy: "user",
      updatedAt: now,
      changeSummary: `Restored from v${target.docRev}`,
    });
    if (!nextDoc) return { ok: false, reason: "invalid", message: "Restored version failed validation." };

    const rev = (base?.rev ?? 0) + 1;
    const probeWs = {
      ...replaceElementInWorkspace(
        baseDoc,
        found,
        liveDocElementMeta(nextDoc, "00000000-0000-4000-8000-000000000000"),
        target.title !== current.title ? tabLabelForDocument(target.title) : undefined,
      ),
      rev,
    };
    const byteErr = checkPayloadBytes(nextDoc, probeWs);
    if (byteErr) return { ok: false, reason: "invalid", message: byteErr };

    const docSurfaceId = await saveSurface(tx, {
      threadId,
      runId: null,
      variant: 1,
      payload: nextDoc,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: found.element.surfaceId,
      rerenderOf: null,
      model: null,
      latencyMs: null,
      outputTokens: null,
    });

    const nextWorkspace = parseWorkspacePayload({
      ...replaceElementInWorkspace(
        baseDoc,
        found,
        liveDocElementMeta(nextDoc, docSurfaceId),
        target.title !== current.title ? tabLabelForDocument(target.title) : undefined,
      ),
      rev,
    });
    if (!nextWorkspace) throw new Error("live-document: restore workspace failed schema validation");

    await saveSurface(tx, {
      threadId,
      runId: null,
      variant: 1,
      payload: nextWorkspace,
      fallbackPayload: null,
      gathered: emptyGathered(),
      outcome: "valid",
      supersedes: base?.headId ?? null,
      rerenderOf: null,
      model: null,
      latencyMs: null,
      outputTokens: null,
    });

    return { ok: true, document: nextDoc, surfaceId: docSurfaceId, rev };
  });
}
