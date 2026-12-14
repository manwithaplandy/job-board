// Live document tools for interactive collaborative résumé & career document editing:
//   create_live_document   — opens a new live document in the workspace pane beside the chat
//   read_live_document     — reads the latest markdown content (including human edits) & comments
//   update_live_document   — applies targeted find/replace edits or full updates, optionally resolving comments
//   comment_live_document  — adds anchored coaching comments, replies to human comments, or resolves/reopens threads
//
// Attended interactive turns only (like edit_workspace and read_workspace). Caller identity
// always comes from ToolCtx, never from model input.
import { tool } from "ai";
import { z } from "zod";
import type { LiveDocumentRevision, ToolCtx } from "@/lib/agent/tools";
import { untrustedBlock } from "@/lib/agent/untrusted";
import {
  DocumentEditSchema,
  LIVE_DOC_KINDS,
  LIVE_DOC_LIMITS,
  LIVE_DOCUMENT_TAG,
  openCommentsCount,
} from "@/lib/agent/workspace/liveDocument";
import type { LiveDocumentMutationOutput, ReadLiveDocumentOutput } from "@/lib/agent/workspace/liveDocumentOutput";
import {
  commitCommentLiveDocumentByAgent,
  commitCreateLiveDocument,
  commitUpdateLiveDocumentByAgent,
  readLiveDocumentForThread,
  type AgentDocumentMutationResult,
} from "@/lib/agent/workspace/liveDocumentStore";
import { JOB_ID_RE } from "@/lib/jobIdValidator";

const LIVE_DOC_RUN_ENDED = "This turn can no longer change the live document. Finish the answer in text.";

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

export const CreateLiveDocumentInputSchema = z
  .object({
    documentId: z
      .string()
      .min(1)
      .max(40)
      .optional()
      .describe("Optional lowercase slug id (e.g. 'staff-engineer-resume'). Auto-generated from title if omitted."),
    title: z.string().min(1).max(LIVE_DOC_LIMITS.titleMax).describe("Short display title shown in the document header and workspace tab."),
    kind: z
      .enum(LIVE_DOC_KINDS)
      .default("resume")
      .describe("Document type: 'resume' (default), 'cover_letter', or 'document'."),
    content: z
      .string()
      .min(1)
      .max(LIVE_DOC_LIMITS.contentMaxChars)
      .describe("Full Markdown content of the document (use # for name/title, ## for sections, ### for roles, - for bullets)."),
    jobId: z
      .string()
      .regex(JOB_ID_RE)
      .max(300)
      .optional()
      .describe("Optional job id when tailoring this document for a specific posting."),
    comments: z
      .array(
        z
          .object({
            quote: z
              .string()
              .min(1)
              .max(LIVE_DOC_LIMITS.quoteMax)
              .optional()
              .describe("Exact phrase from content to anchor this comment on."),
            body: z.string().min(1).max(LIVE_DOC_LIMITS.commentBodyMax).describe("Your coaching note or question for the user."),
          })
          .strict(),
      )
      .max(10)
      .optional()
      .describe("Optional initial anchored comments or questions to highlight on the draft."),
  })
  .strict();
export type CreateLiveDocumentInput = z.infer<typeof CreateLiveDocumentInputSchema>;

export const ReadLiveDocumentInputSchema = z
  .object({
    documentId: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("The live document id from workspace_index. Omit if there is only one live document in the workspace."),
  })
  .strict();
export type ReadLiveDocumentInput = z.infer<typeof ReadLiveDocumentInputSchema>;

export const UpdateLiveDocumentInputSchema = z
  .object({
    documentId: z.string().min(1).max(64).describe("The live document id from workspace_index."),
    title: z.string().min(1).max(LIVE_DOC_LIMITS.titleMax).optional().describe("Optional new title for the document."),
    content: z
      .string()
      .min(1)
      .max(LIVE_DOC_LIMITS.contentMaxChars)
      .optional()
      .describe("Full replacement Markdown content. Omit when using targeted edits."),
    edits: z
      .array(DocumentEditSchema)
      .min(1)
      .max(LIVE_DOC_LIMITS.editsPerCall)
      .optional()
      .describe("Targeted find-and-replace edits applied in order; each find must match exact text once. Prefer this for focused updates."),
    summary: z
      .string()
      .min(1)
      .max(LIVE_DOC_LIMITS.summaryMax)
      .optional()
      .describe("Brief note of what changed, shown in version history (e.g. 'Quantified latency impact in Senior Engineer bullets')."),
    resolveCommentIds: z
      .array(z.string().min(1).max(40))
      .max(20)
      .optional()
      .describe("Optional comment ids (e.g. ['c-1', 'c-2']) addressed by this update, to mark resolved atomically."),
  })
  .strict();
export type UpdateLiveDocumentInput = z.infer<typeof UpdateLiveDocumentInputSchema>;

export const CommentLiveDocumentInputSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("add"),
      documentId: z.string().min(1).max(64),
      quote: z
        .string()
        .min(1)
        .max(LIVE_DOC_LIMITS.quoteMax)
        .optional()
        .describe("Exact phrase from the document to highlight and anchor this comment on."),
      body: z.string().min(1).max(LIVE_DOC_LIMITS.commentBodyMax).describe("The comment text."),
    })
    .strict(),
  z
    .object({
      action: z.literal("reply"),
      documentId: z.string().min(1).max(64),
      commentId: z.string().min(1).max(40).describe("The comment id to reply to (e.g. 'c-1')."),
      body: z.string().min(1).max(LIVE_DOC_LIMITS.commentBodyMax).describe("Your reply to the thread."),
    })
    .strict(),
  z
    .object({
      action: z.literal("resolve"),
      documentId: z.string().min(1).max(64),
      commentId: z.string().min(1).max(40).describe("The comment id to mark resolved."),
      body: z
        .string()
        .min(1)
        .max(LIVE_DOC_LIMITS.commentBodyMax)
        .optional()
        .describe("Optional closing reply added before resolving."),
    })
    .strict(),
  z
    .object({
      action: z.literal("reopen"),
      documentId: z.string().min(1).max(64),
      commentId: z.string().min(1).max(40).describe("The resolved comment id to reopen."),
    })
    .strict(),
]);
export type CommentLiveDocumentInput = z.infer<typeof CommentLiveDocumentInputSchema>;

// ---------------------------------------------------------------------------
// Execution helpers
// ---------------------------------------------------------------------------

function toMutationOutput(result: AgentDocumentMutationResult): LiveDocumentMutationOutput {
  if (result.ok) {
    return {
      outcome: "valid",
      documentId: result.documentId,
      tabId: result.tabId,
      surfaceId: result.surfaceId,
      workspaceSurfaceId: result.workspaceSurfaceId,
      docRev: result.docRev,
      rev: result.rev,
      receipt: result.receipt,
      index: result.index,
      ...(result.commentId ? { commentId: result.commentId } : {}),
      ...(result.commentIds ? { commentIds: result.commentIds } : {}),
    };
  }
  if (result.reason === "run_not_live") return { outcome: "limit", errors: [LIVE_DOC_RUN_ENDED] };
  return { outcome: "invalid", errors: result.errors, index: result.index };
}

export async function runCreateLiveDocument(ctx: ToolCtx, input: CreateLiveDocumentInput): Promise<LiveDocumentMutationOutput> {
  const result = await commitCreateLiveDocument(ctx, {
    documentId: input.documentId,
    title: input.title,
    kind: input.kind,
    content: input.content,
    jobId: input.jobId,
    comments: input.comments,
  });
  if (result.ok) rememberRevision(ctx, result);
  return toMutationOutput(result);
}

function rememberRevision(ctx: ToolCtx, { documentId, docRev, surfaceId }: LiveDocumentRevision & { documentId: string }) {
  ctx.liveDocumentRevisions ??= new Map();
  ctx.liveDocumentRevisions.set(documentId, { docRev, surfaceId });
}

export async function runReadLiveDocument(ctx: ToolCtx, input: ReadLiveDocumentInput): Promise<ReadLiveDocumentOutput> {
  const threadId = ctx.threadId;
  if (threadId === null) throw new Error("read_live_document: a workspace needs a thread");
  const result = await readLiveDocumentForThread(ctx.userId, threadId, input.documentId);
  if (!result.ok) {
    return {
      status: result.reason,
      message: result.message,
      available: result.available,
      rev: result.workspaceRev,
      index: result.index,
    };
  }
  const { document } = result;
  rememberRevision(ctx, { documentId: document.documentId, docRev: document.docRev, surfaceId: result.surfaceId });
  return {
    status: "ok",
    documentId: document.documentId,
    tabId: result.tabId,
    title: document.title,
    kind: document.docKind,
    docRev: document.docRev,
    updatedBy: document.updatedBy,
    updatedAt: document.updatedAt,
    ...(document.jobId ? { jobId: document.jobId } : {}),
    content: untrustedBlock(LIVE_DOCUMENT_TAG, document.content),
    openCommentCount: openCommentsCount(document),
    comments: document.comments,
    rev: result.workspaceRev,
    index: result.index,
  };
}

export async function runUpdateLiveDocument(ctx: ToolCtx, input: UpdateLiveDocumentInput): Promise<LiveDocumentMutationOutput> {
  // Capture the revision before any awaits. Parallel tool calls must not
  // silently adopt a new revision returned while this call waits for the lock.
  const expected = ctx.liveDocumentRevisions?.get(input.documentId);
  const result = await commitUpdateLiveDocumentByAgent(ctx, input, expected);
  if (result.ok) rememberRevision(ctx, result);
  return toMutationOutput(result);
}

export async function runCommentLiveDocument(ctx: ToolCtx, input: CommentLiveDocumentInput): Promise<LiveDocumentMutationOutput> {
  const previous = ctx.liveDocumentRevisions?.get(input.documentId);
  const result = await commitCommentLiveDocumentByAgent(ctx, input, previous);
  // A comment does not return the document text. Only carry the read forward
  // when it directly superseded the exact surface we read.
  if (result.ok && previous && result.previousSurfaceId === previous.surfaceId && result.docRev === previous.docRev + 1) {
    rememberRevision(ctx, result);
  }
  return toMutationOutput(result);
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

export function liveDocumentTools(ctx: ToolCtx) {
  return {
    create_live_document: tool({
      description:
        "Create an interactive live document (such as a résumé or cover letter) in the workspace pane beside the chat, " +
        "where both you and the user can directly edit the Markdown and exchange anchored inline comments. " +
        "Before creating a résumé document, call get_resume (and get_job / get_review if tailoring for a role) so every fact is grounded.",
      inputSchema: CreateLiveDocumentInputSchema,
      execute: (input): Promise<LiveDocumentMutationOutput> => runCreateLiveDocument(ctx, input),
    }),
    read_live_document: tool({
      description:
        "Read a live document's latest Markdown content (including any direct edits the user made) and all comment threads. " +
        "The content is returned inside a <live_document> untrusted block; copy find strings for update_live_document directly from the text inside that block.",
      inputSchema: ReadLiveDocumentInputSchema,
      execute: (input): Promise<ReadLiveDocumentOutput> => runReadLiveDocument(ctx, input),
    }),
    update_live_document: tool({
      description:
        "Update an existing live document in place. Prefer targeted find/replace edits for focused revisions (each find must match exact text once), " +
        "or pass full content for a major rewrite. Pass resolveCommentIds to resolve comments addressed by the edit in the same step.",
      inputSchema: UpdateLiveDocumentInputSchema,
      execute: (input): Promise<LiveDocumentMutationOutput> => runUpdateLiveDocument(ctx, input),
    }),
    comment_live_document: tool({
      description:
        "Add an anchored comment (with an exact quote from the document) or general comment, reply to an existing comment thread, " +
        "or resolve/reopen a comment on a live document.",
      inputSchema: CommentLiveDocumentInputSchema,
      execute: (input): Promise<LiveDocumentMutationOutput> => runCommentLiveDocument(ctx, input),
    }),
  };
}
