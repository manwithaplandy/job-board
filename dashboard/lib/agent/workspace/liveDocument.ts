// Live document model (interactive collaborative documents — résumés, cover letters, notes —
// stored as versioned rows in `agent_surfaces` with variant = 1, payload.version = 4, and linked
// from a workspace tab as a `LiveDocument` element). Pure and client-importable: no database, no
// randomness. One Zod schema validates storage reads, agent tool writes, and human edits so
// serialize/deserialize can never drift.
import { z } from "zod";
import { hasClosingTag } from "@/lib/agent/untrusted";
import { OMITTED_DOCUMENT } from "@/lib/agent/omittedMarker";
import { RESERVED_SLUGS, SlugSchema } from "@/lib/agent/workspace/schema";
import { safeText } from "@/lib/agent/workspace/text";
import { VIEW_TITLE_MAX, WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { JOB_ID_RE } from "@/lib/jobIdValidator";
import { parseOrNull } from "@/lib/zodParse";

export const LIVE_DOCUMENT_VERSION = 4 as const;
export const LIVE_DOCUMENT_TAG = "live_document" as const;

export const LIVE_DOC_KINDS = ["resume", "cover_letter", "document"] as const;
export type LiveDocKind = (typeof LIVE_DOC_KINDS)[number];

export const LIVE_DOC_AUTHORS = ["agent", "user"] as const;
export type LiveDocAuthor = (typeof LIVE_DOC_AUTHORS)[number];

export const LIVE_DOC_COMMENT_STATUSES = ["open", "resolved"] as const;
export type LiveDocCommentStatus = (typeof LIVE_DOC_COMMENT_STATUSES)[number];

export const LIVE_DOC_LIMITS = {
  titleMax: VIEW_TITLE_MAX,
  contentMaxChars: 40_000,
  commentsMax: 50,
  repliesPerCommentMax: 20,
  commentBodyMax: 1_500,
  quoteMax: 400,
  summaryMax: 200,
  editsPerCall: 12,
  versionsMax: 25,
} as const;

const COMMENT_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const JOB_ID_SCHEMA = z.string().regex(JOB_ID_RE).max(300);

const nonBlankText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => s.trim().length > 0, { message: "must not be blank" });

export const LiveDocumentReplySchema = z
  .object({
    id: z.string().regex(COMMENT_ID_RE),
    author: z.enum(LIVE_DOC_AUTHORS),
    body: nonBlankText(LIVE_DOC_LIMITS.commentBodyMax),
    createdAt: z.string().min(1).max(64),
  })
  .strict();
export type LiveDocumentReply = z.infer<typeof LiveDocumentReplySchema>;

export const LiveDocumentCommentSchema = z
  .object({
    id: z.string().regex(COMMENT_ID_RE),
    author: z.enum(LIVE_DOC_AUTHORS),
    quote: nonBlankText(LIVE_DOC_LIMITS.quoteMax).optional(),
    body: nonBlankText(LIVE_DOC_LIMITS.commentBodyMax),
    status: z.enum(LIVE_DOC_COMMENT_STATUSES),
    replies: z.array(LiveDocumentReplySchema).max(LIVE_DOC_LIMITS.repliesPerCommentMax),
    createdAt: z.string().min(1).max(64),
    resolvedAt: z.string().min(1).max(64).optional(),
    resolvedBy: z.enum(LIVE_DOC_AUTHORS).optional(),
  })
  .strict();
export type LiveDocumentComment = z.infer<typeof LiveDocumentCommentSchema>;

export const LiveDocumentPayloadSchema = z
  .object({
    version: z.literal(LIVE_DOCUMENT_VERSION),
    kind: z.literal("live_document"),
    documentId: SlugSchema,
    docKind: z.enum(LIVE_DOC_KINDS),
    title: nonBlankText(LIVE_DOC_LIMITS.titleMax),
    content: nonBlankText(LIVE_DOC_LIMITS.contentMaxChars),
    docRev: z.number().int().min(1),
    updatedBy: z.enum(LIVE_DOC_AUTHORS),
    updatedAt: z.string().min(1).max(64),
    changeSummary: nonBlankText(LIVE_DOC_LIMITS.summaryMax).optional(),
    jobId: JOB_ID_SCHEMA.optional(),
    comments: z.array(LiveDocumentCommentSchema).max(LIVE_DOC_LIMITS.commentsMax),
  })
  .strict();
export type LiveDocumentPayload = z.infer<typeof LiveDocumentPayloadSchema>;

/** Summary of one stored revision in the document's supersedes chain (for History UI). */
export interface LiveDocumentVersionSummary {
  surfaceId: string;
  docRev: number;
  title: string;
  updatedBy: LiveDocAuthor;
  updatedAt: string;
  changeSummary?: string;
  openCommentCount: number;
  contentPreview: string;
  content: string;
}

/** Total parser for a stored live document row payload (returns valid typed value or null). */
export function parseLiveDocumentPayload(raw: unknown): LiveDocumentPayload | null {
  return parseOrNull(LiveDocumentPayloadSchema, raw);
}

export function openCommentsCount(doc: Pick<LiveDocumentPayload, "comments">): number {
  let count = 0;
  for (const c of doc.comments) if (c.status === "open") count += 1;
  return count;
}

/**
 * Checks document or comment text before storing:
 * - No NUL character (Postgres jsonb refuses U+0000)
 * - Well-formed UTF-16 (jsonb refuses unpaired surrogates)
 * - Not the omitted history marker (prevents a model copying `[omitted]` into the doc)
 * - No closing `</live_document` tag (preserves untrusted block framing)
 */
export function validateDocumentText(text: string, field: string, opts?: { allowClosingTag?: boolean }): string | null {
  if (text.includes("\u0000")) return `${field}: holds a NUL character (U+0000), which cannot be stored`;
  if (!text.isWellFormed()) return `${field}: is not well-formed text (an unpaired surrogate)`;
  if (text.trim() === OMITTED_DOCUMENT) {
    return `${field}: is ${OMITTED_DOCUMENT}, the history marker. Call read_live_document to read the document.`;
  }
  if (!opts?.allowClosingTag && hasClosingTag(LIVE_DOCUMENT_TAG, text)) {
    return `${field}: contains </${LIVE_DOCUMENT_TAG}, which is not allowed`;
  }
  return null;
}

export type DocumentEdit = { find: string; replace: string };

export const DocumentEditSchema = z
  .object({
    find: z.string().min(1, "must not be empty").max(LIVE_DOC_LIMITS.contentMaxChars),
    replace: z.string().max(LIVE_DOC_LIMITS.contentMaxChars),
  })
  .strict() satisfies z.ZodType<DocumentEdit>;

function occurrences(text: string, find: string): { count: number; first: number } {
  let count = 0;
  let first = -1;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + 1)) {
    if (count === 0) first = at;
    count += 1;
  }
  return { count, first };
}

/**
 * Applies exact find-and-replace edits in order to a live document's markdown content.
 * Each `find` must match exactly once; stops at the first failing edit with actionable errors.
 */
export function applyDocumentEdits(
  content: string,
  edits: readonly DocumentEdit[],
): { ok: true; content: string } | { ok: false; errors: string[] } {
  let doc = content;
  for (const [i, edit] of edits.entries()) {
    const findErr = validateDocumentText(edit.find, `edits.${i}.find`);
    if (findErr) return { ok: false, errors: [findErr] };
    const replaceErr = validateDocumentText(edit.replace, `edits.${i}.replace`);
    if (replaceErr) return { ok: false, errors: [replaceErr] };
    if (edit.find.length === 0) return { ok: false, errors: [`edits.${i}.find: must not be empty`] };
    if (edit.find === edit.replace) {
      return { ok: false, errors: [`edits.${i}.replace: is the same as find; the edit changes nothing`] };
    }
    const { count, first } = occurrences(doc, edit.find);
    if (count !== 1) {
      return {
        ok: false,
        errors: [`edits.${i}.find: matched ${count} times; it must match exactly once. Call read_live_document for exact text.`],
      };
    }
    // Slice rather than String.replace so `$&` / `$1` sequences in replacement stay literal.
    doc = doc.slice(0, first) + edit.replace + doc.slice(first + edit.find.length);
  }
  if (doc.trim() === "") return { ok: false, errors: ["content: edits left the document blank"] };
  if (doc.length > LIVE_DOC_LIMITS.contentMaxChars) {
    return { ok: false, errors: [`content: exceeds ${LIVE_DOC_LIMITS.contentMaxChars} characters after edits`] };
  }
  return { ok: true, content: doc };
}

const RESERVED_SET: ReadonlySet<string> = new Set(RESERVED_SLUGS);

/**
 * Derives a valid, unique workspace slug (`^[a-z0-9][a-z0-9-]{0,39}$`) from a title,
 * avoiding reserved slugs and any existing IDs in `taken`.
 */
export function slugifyDocumentId(title: string, taken: ReadonlySet<string>, fallback = "resume-draft"): string {
  const cleaned = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  let base = cleaned.length > 0 ? cleaned : fallback;
  if (RESERVED_SET.has(base)) base = `${base}-doc`;
  if (!taken.has(base) && SlugSchema.safeParse(base).success) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 40 - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!taken.has(candidate) && !RESERVED_SET.has(candidate) && SlugSchema.safeParse(candidate).success) {
      return candidate;
    }
  }
  return `${fallback.slice(0, 30)}-${Date.now().toString(36).slice(-6)}`;
}

/** Clamps and cleans a title to the workspace tab label max (40 chars). */
export function tabLabelForDocument(title: string): string {
  const cleaned = safeText(title, WORKSPACE_LIMITS.labelMax);
  return cleaned.length > 0 ? cleaned : "Live document";
}

/** Clamps and cleans a document title to LIVE_DOC_LIMITS.titleMax (80 chars). */
export function cleanDocumentTitle(title: string): string {
  return safeText(title, LIVE_DOC_LIMITS.titleMax);
}

/** Sequential readable comment id: c-1, c-2, ... */
export function nextCommentId(comments: readonly Pick<LiveDocumentComment, "id">[]): string {
  let max = 0;
  for (const c of comments) {
    const m = /^c-(\d+)$/.exec(c.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `c-${max + 1}`;
}

/** Sequential readable reply id: r-1, r-2, ... */
export function nextReplyId(replies: readonly Pick<LiveDocumentReply, "id">[]): string {
  let max = 0;
  for (const r of replies) {
    const m = /^r-(\d+)$/.exec(r.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `r-${max + 1}`;
}

export interface QuoteMatch {
  commentId: string;
  start: number;
  end: number;
}

/**
 * Finds the first non-overlapping match in `text` for each comment that has a `quote`.
 * Used to highlight anchored comments inside rendered document blocks.
 */
export function findQuoteMatchesInText(
  text: string,
  comments: readonly Pick<LiveDocumentComment, "id" | "quote" | "status">[],
  opts?: { includeResolved?: boolean },
): QuoteMatch[] {
  const candidates: QuoteMatch[] = [];
  for (const c of comments) {
    if (!c.quote) continue;
    if (!opts?.includeResolved && c.status !== "open") continue;
    const idx = text.indexOf(c.quote);
    if (idx >= 0) {
      candidates.push({ commentId: c.id, start: idx, end: idx + c.quote.length });
    }
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: QuoteMatch[] = [];
  let cursor = 0;
  for (const m of candidates) {
    if (m.start >= cursor) {
      kept.push(m);
      cursor = m.end;
    }
  }
  return kept;
}

/** Removes simple inline Markdown formatting (**bold**, *italic*, `code`) for matching rendered selections. */
export function stripInlineMarkdown(text: string): string {
  return text.replace(/\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g, (_, b?: string, i?: string, c?: string) => b ?? i ?? c ?? "");
}

/** True when the comment's quote still appears in the document content (exact, whitespace-normalized, or stripped inline markdown). */
export function quoteExistsInDocument(content: string, quote: string): boolean {
  if (content.includes(quote)) return true;
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const nq = norm(quote);
  if (nq.length === 0) return false;
  return norm(content).includes(nq) || norm(stripInlineMarkdown(content)).includes(norm(stripInlineMarkdown(nq)));
}

/** Human-readable display label for a document kind. */
export function docKindLabel(kind: LiveDocKind): string {
  switch (kind) {
    case "resume":
      return "Résumé";
    case "cover_letter":
      return "Cover letter";
    case "document":
      return "Document";
  }
}

/** Builds a clean `.md` download filename from a title or slug. */
export function markdownFilename(title: string, fallbackSlug: string): string {
  const slug = slugifyDocumentId(title, new Set(), fallbackSlug);
  return `${slug}.md`;
}
