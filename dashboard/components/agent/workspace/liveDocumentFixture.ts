import { LIVE_DOCUMENT_VERSION, type LiveDocumentPayload, type LiveDocumentVersionSummary } from "@/lib/agent/workspace/liveDocument";

/** The agent harness's live résumé. The previous draft is long enough to scroll even in a wide pane. */
export const LIVE_DOCUMENT: LiveDocumentPayload = {
  version: LIVE_DOCUMENT_VERSION,
  kind: "live_document",
  documentId: "platform-resume",
  docKind: "resume",
  title: "Platform résumé",
  content: "# Sam Rivera\n\n## Experience\n\n- Replaced three build pipelines with a shared `buildctl` workflow.",
  docRev: 2,
  updatedBy: "user",
  updatedAt: "2026-11-25T12:00:00.000Z",
  changeSummary: "Shortened the experience section",
  comments: [],
};

const firstDraft = [
  "# Sam Rivera",
  "",
  "## Experience",
  "",
  "### Platform engineer at Acme",
  "",
  "- Migrated three build pipelines to a shared workflow.",
  "- Reduced build time by caching dependencies.",
  "- Added a dashboard to track slow builds.",
  "",
  "### Systems engineer at Globex",
  "",
  "- Automated staging releases.",
  "- Introduced a weekly rotation for release support.",
  "- Wrote a guide for new engineers.",
  "",
  "## Skills",
  "",
  "TypeScript, Python, PostgreSQL and Linux",
].join("\n");

export const LIVE_DOCUMENT_VERSIONS: LiveDocumentVersionSummary[] = [
  {
    surfaceId: "00000000-0000-4000-8000-0000000000c2",
    docRev: LIVE_DOCUMENT.docRev,
    title: LIVE_DOCUMENT.title,
    updatedBy: LIVE_DOCUMENT.updatedBy,
    updatedAt: LIVE_DOCUMENT.updatedAt,
    changeSummary: LIVE_DOCUMENT.changeSummary,
    openCommentCount: 0,
    contentPreview: "# Sam Rivera · ## Experience",
    content: LIVE_DOCUMENT.content,
  },
  {
    surfaceId: "00000000-0000-4000-8000-0000000000c1",
    docRev: 1,
    title: LIVE_DOCUMENT.title,
    updatedBy: "agent",
    updatedAt: "2026-11-25T11:45:00.000Z",
    changeSummary: "First draft",
    openCommentCount: 0,
    contentPreview: "# Sam Rivera · ## Experience",
    content: firstDraft,
  },
];
