// Pure, client-importable output schemas for the live document agent tools.
// Used by AgentChat (for receipts & refresh), loop.ts (for workspace rev tracking), and
// messageCodec.ts (for history redaction).
import { z } from "zod";
import { EditReceiptSchema } from "@/lib/agent/workspace/editOutput";
import { LIVE_DOC_AUTHORS, LIVE_DOC_COMMENT_STATUSES, LIVE_DOC_KINDS } from "@/lib/agent/workspace/liveDocument";
import type { Receipt } from "@/lib/agent/workspace/receipt";
import { SlugSchema } from "@/lib/agent/workspace/schema";

const errors = z.array(z.string()).max(50);

export const LiveDocumentMutationOutputSchema = z.union([
  z.object({
    outcome: z.literal("valid"),
    documentId: SlugSchema,
    tabId: SlugSchema,
    surfaceId: z.uuid(),
    workspaceSurfaceId: z.uuid(),
    docRev: z.number().int().min(1),
    rev: z.number().int().min(1),
    receipt: EditReceiptSchema,
    index: z.string(),
    commentId: z.string().optional(),
    commentIds: z.array(z.string()).optional(),
  }),
  z.object({ outcome: z.literal("invalid"), errors, index: z.string() }),
  z.object({ outcome: z.literal("limit"), errors }),
]);
export type LiveDocumentMutationOutput = z.infer<typeof LiveDocumentMutationOutputSchema>;

export const ReadLiveDocumentCommentSchema = z.object({
  id: z.string(),
  author: z.enum(LIVE_DOC_AUTHORS),
  quote: z.string().optional(),
  body: z.string(),
  status: z.enum(LIVE_DOC_COMMENT_STATUSES),
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
  resolvedBy: z.enum(LIVE_DOC_AUTHORS).optional(),
  replies: z.array(
    z.object({
      id: z.string(),
      author: z.enum(LIVE_DOC_AUTHORS),
      body: z.string(),
      createdAt: z.string(),
    }),
  ),
});

export const ReadLiveDocumentOutputSchema = z.union([
  z.object({
    status: z.literal("ok"),
    documentId: SlugSchema,
    tabId: SlugSchema,
    title: z.string(),
    kind: z.enum(LIVE_DOC_KINDS),
    docRev: z.number().int().min(1),
    updatedBy: z.enum(LIVE_DOC_AUTHORS),
    updatedAt: z.string(),
    jobId: z.string().optional(),
    content: z.string().nullable(),
    contentOmitted: z.literal(true).optional(),
    openCommentCount: z.number().int().min(0),
    comments: z.array(ReadLiveDocumentCommentSchema),
    rev: z.number().int().min(0),
    index: z.string(),
  }),
  z.object({
    status: z.enum(["not_found", "ambiguous", "unreadable"]),
    message: z.string(),
    available: z.array(
      z.object({
        documentId: z.string(),
        tabId: z.string(),
        title: z.string(),
        docRev: z.number().int().min(1),
        openCommentCount: z.number().int().min(0),
      }),
    ),
    rev: z.number().int().min(0),
    index: z.string(),
  }),
]);
export type ReadLiveDocumentOutput = z.infer<typeof ReadLiveDocumentOutputSchema>;

export const LIVE_DOCUMENT_MUTATION_TOOLS: ReadonlySet<string> = new Set([
  "create_live_document",
  "update_live_document",
  "comment_live_document",
]);

export function isLiveDocumentMutationTool(name: string): boolean {
  return LIVE_DOCUMENT_MUTATION_TOOLS.has(name);
}

/** The receipt of an accepted live document mutation tool output, or null. */
export function acceptedLiveDocumentReceipt(output: unknown): Receipt | null {
  const parsed = LiveDocumentMutationOutputSchema.safeParse(output);
  if (!parsed.success || parsed.data.outcome !== "valid") return null;
  return parsed.data.receipt;
}
