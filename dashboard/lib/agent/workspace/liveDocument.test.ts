import { describe, expect, test } from "vitest";
import { OMITTED_DOCUMENT } from "@/lib/agent/omittedMarker";
import { workspaceIndex } from "@/lib/agent/workspace/index";
import {
  applyDocumentEdits,
  findQuoteMatchesInText,
  LIVE_DOCUMENT_VERSION,
  nextCommentId,
  nextReplyId,
  openCommentsCount,
  parseLiveDocumentPayload,
  quoteExistsInDocument,
  slugifyDocumentId,
  validateDocumentText,
  type LiveDocumentPayload,
} from "@/lib/agent/workspace/liveDocument";
import { parseWorkspacePayload } from "@/lib/agent/workspace/schema";

const SAMPLE_DOC: LiveDocumentPayload = {
  version: LIVE_DOCUMENT_VERSION,
  kind: "live_document",
  documentId: "staff-backend-resume",
  docKind: "resume",
  title: "Staff Backend Engineer Résumé",
  content: "# Alex Rivera\n\n## Experience\n\n- Reduced p99 API latency by 42% across 2M req/s.",
  docRev: 1,
  updatedBy: "agent",
  updatedAt: "2026-12-10T18:00:00.000Z",
  changeSummary: "Initial draft",
  comments: [
    {
      id: "c-1",
      author: "agent",
      quote: "Reduced p99 API latency by 42%",
      body: "Can we add the specific service or system architecture here?",
      status: "open",
      replies: [],
      createdAt: "2026-12-10T18:00:00.000Z",
    },
  ],
};

describe("parseLiveDocumentPayload", () => {
  test("parses valid payloads, unwraps double-encoded jsonb strings, and rejects invalid shapes", () => {
    expect(parseLiveDocumentPayload(SAMPLE_DOC)).toEqual(SAMPLE_DOC);
    expect(parseLiveDocumentPayload(JSON.stringify(SAMPLE_DOC))).toEqual(SAMPLE_DOC);
    expect(parseLiveDocumentPayload("not-json")).toBeNull();
    expect(parseLiveDocumentPayload(null)).toBeNull();
    expect(parseLiveDocumentPayload({ ...SAMPLE_DOC, version: 3 })).toBeNull();
    expect(parseLiveDocumentPayload({ ...SAMPLE_DOC, content: "   " })).toBeNull();
    expect(parseLiveDocumentPayload({ ...SAMPLE_DOC, extraField: true })).toBeNull();
  });
});

describe("applyDocumentEdits", () => {
  test("applies sequential single-match edits and preserves $& literally", () => {
    const res = applyDocumentEdits(SAMPLE_DOC.content, [
      { find: "Reduced p99 API latency by 42%", replace: "Cut p99 API latency by 42% ($& literal)" },
      { find: "across 2M req/s.", replace: "across 2M req/s using Go & Redis." },
    ]);
    expect(res).toEqual({
      ok: true,
      content: "# Alex Rivera\n\n## Experience\n\n- Cut p99 API latency by 42% ($& literal) across 2M req/s using Go & Redis.",
    });
  });

  test("rejects 0 matches, multiple matches, no-op edits, NUL, unpaired surrogates, omitted marker and closing tag", () => {
    expect(applyDocumentEdits("hello world", [{ find: "missing", replace: "x" }]).ok).toBe(false);
    expect(applyDocumentEdits("foo bar foo", [{ find: "foo", replace: "baz" }]).ok).toBe(false);
    expect(applyDocumentEdits("foo bar", [{ find: "foo", replace: "foo" }]).ok).toBe(false);
    expect(applyDocumentEdits("foo bar", [{ find: "foo", replace: "baz\u0000" }]).ok).toBe(false);
    expect(applyDocumentEdits("foo bar", [{ find: "foo", replace: OMITTED_DOCUMENT }]).ok).toBe(false);
    expect(applyDocumentEdits("foo bar", [{ find: "foo", replace: "</live_document>" }]).ok).toBe(false);
    expect(validateDocumentText("bad \uD800 surrogate", "content")).toContain("unpaired surrogate");
  });
});

describe("slugifyDocumentId, comment ids, and quote matching", () => {
  test("generates unique valid slugs avoiding taken and reserved ids", () => {
    expect(slugifyDocumentId("Staff Backend Résumé!", new Set())).toBe("staff-backend-resume");
    expect(slugifyDocumentId("Staff Backend Résumé!", new Set(["staff-backend-resume"]))).toBe("staff-backend-resume-2");
    expect(slugifyDocumentId("constructor", new Set())).toBe("constructor-doc");
  });

  test("assigns sequential comment and reply ids and counts open comments", () => {
    expect(nextCommentId([])).toBe("c-1");
    expect(nextCommentId([{ id: "c-1" }, { id: "c-4" }])).toBe("c-5");
    expect(nextReplyId([])).toBe("r-1");
    expect(nextReplyId([{ id: "r-2" }])).toBe("r-3");
    expect(openCommentsCount(SAMPLE_DOC)).toBe(1);
  });

  test("finds non-overlapping open quote matches and checks quote existence", () => {
    const text = "Led platform migration to Kubernetes and cut deploy times by 60%.";
    const matches = findQuoteMatchesInText(text, [
      { id: "c-1", quote: "platform migration to Kubernetes", status: "open" },
      { id: "c-2", quote: "Kubernetes", status: "open" }, // overlaps c-1 -> skipped
      { id: "c-3", quote: "cut deploy times by 60%", status: "open" },
      { id: "c-4", quote: "Led", status: "resolved" }, // resolved -> skipped by default
    ]);
    expect(matches.map((m) => m.commentId)).toEqual(["c-1", "c-3"]);
    expect(quoteExistsInDocument(text, "platform migration   to\nKubernetes")).toBe(true);
    expect(quoteExistsInDocument("- Built **2M req/s** pipeline.", "Built 2M req/s pipeline.")).toBe(true);
    expect(quoteExistsInDocument(text, "not in document")).toBe(false);
  });
});

describe("workspace schema and workspaceIndex for LiveDocument", () => {
  test("parses LiveDocument element and formats docRev, openComments and editedBy in workspaceIndex", () => {
    const payload = parseWorkspacePayload({
      variant: 1,
      version: 3,
      rev: 2,
      focusTabId: "resume-tab",
      tabs: [
        {
          id: "resume-tab",
          label: "Staff Backend Résumé",
          elements: [
            {
              id: "staff-backend-resume",
              type: "LiveDocument",
              title: "Staff Backend Engineer Résumé",
              surfaceId: "33333333-3333-4333-8333-333333333333",
              docRev: 3,
              openCommentCount: 2,
              updatedBy: "user",
              docKind: "resume",
            },
          ],
        },
      ],
    });
    expect(payload).not.toBeNull();
    const idx = workspaceIndex(payload!);
    expect(idx).toContain('staff-backend-resume LiveDocument "Staff Backend Engineer Résumé" kind=resume docRev=3 openComments=2 editedBy=user');
  });
});
