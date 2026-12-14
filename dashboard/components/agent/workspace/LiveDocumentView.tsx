"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  History,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import { useAppToast } from "@/components/ui/useAppToast";
import { useAgentHost } from "@/components/agent/agentHost";
import {
  docKindLabel,
  findQuoteMatchesInText,
  LIVE_DOC_LIMITS,
  markdownFilename,
  openCommentsCount,
  quoteExistsInDocument,
  stripInlineMarkdown,
  type LiveDocumentComment,
  type LiveDocumentPayload,
  type LiveDocumentVersionSummary,
} from "@/lib/agent/workspace/liveDocument";
import type { HostLiveDocumentElement } from "@/lib/agent/workspace/host";
import "./live-document.css";

type DocMode = "review" | "edit" | "history";
type CommentFilter = "open" | "resolved" | "all";
type DocumentSnapshot = LiveDocumentPayload & { surfaceId: string; earlierIds: readonly string[] };

export interface LiveDocumentViewProps {
  threadId: string | null;
  element: HostLiveDocumentElement;
  onRefreshWorkspace?: (expectedDocumentSurface?: string) => Promise<boolean>;
  onSteer?: (prompt: string) => void;
  agentBusy?: boolean;
}

// ---------------------------------------------------------------------------
// Safe Markdown block parser & inline quote highlighter (no raw HTML)
// ---------------------------------------------------------------------------

type DocBlock =
  | { kind: "h1" | "h2" | "h3" | "p"; text: string }
  | { kind: "hr" }
  | { kind: "ul"; items: string[] };

function parseMarkdownBlocks(markdown: string): DocBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: DocBlock[] = [];
  let paragraph: string[] = [];
  let bullets: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "p", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushBullets = () => {
    if (bullets.length === 0) return;
    blocks.push({ kind: "ul", items: bullets });
    bullets = [];
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      flushParagraph();
      flushBullets();
      continue;
    }
    if (/^---+$|^\*\*\*+$/.test(trimmed)) {
      flushParagraph();
      flushBullets();
      blocks.push({ kind: "hr" });
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      flushBullets();
      const level = heading[1].length;
      blocks.push({ kind: level === 1 ? "h1" : level === 2 ? "h2" : "h3", text: heading[2].trim() });
      continue;
    }
    const bullet = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (bullet) {
      flushParagraph();
      bullets.push(bullet[1].trim());
      continue;
    }
    flushBullets();
    paragraph.push(trimmed);
  }
  flushParagraph();
  flushBullets();
  return blocks;
}

/** Renders simple inline Markdown (**bold**, *italic*, `code`) as safe React elements. */
function renderInlineMarkdown(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**")) out.push(<strong key={match.index}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("*")) out.push(<em key={match.index}>{token.slice(1, -1)}</em>);
    else out.push(<code key={match.index} className="live-doc__inline-code">{token.slice(1, -1)}</code>);
    last = match.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Renders text with inline comment quote highlights (preserving inline markdown outside quotes). */
function renderTextWithHighlights(
  text: string,
  comments: readonly LiveDocumentComment[],
  activeCommentId: string | null,
): { nodes: ReactNode[]; matchedCommentIds: string[] } {
  const matches = findQuoteMatchesInText(text, comments);
  const plain = stripInlineMarkdown(text);
  const fallbackIds = comments
    .filter((c) => c.status === "open" && c.quote && !matches.some((m) => m.commentId === c.id) && plain.includes(stripInlineMarkdown(c.quote)))
    .map((c) => c.id);
  if (matches.length === 0) return { nodes: renderInlineMarkdown(text), matchedCommentIds: fallbackIds };

  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) {
      nodes.push(<Fragment key={`t-${cursor}`}>{renderInlineMarkdown(text.slice(cursor, m.start))}</Fragment>);
    }
    nodes.push(
      <mark
        key={`m-${m.commentId}-${m.start}`}
        className="live-doc__mark"
        data-comment-id={m.commentId}
        data-active={activeCommentId === m.commentId ? "true" : undefined}
      >
        {renderInlineMarkdown(text.slice(m.start, m.end))}
      </mark>,
    );
    cursor = m.end;
  }
  if (cursor < text.length) {
    nodes.push(<Fragment key={`t-${cursor}`}>{renderInlineMarkdown(text.slice(cursor))}</Fragment>);
  }
  return { nodes, matchedCommentIds: [...matches.map((m) => m.commentId), ...fallbackIds] };
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function includesRevision(doc: DocumentSnapshot, source: DocumentSnapshot) {
  return doc.surfaceId === source.surfaceId || (
    doc.documentId === source.documentId && doc.docRev > source.docRev && doc.earlierIds.includes(source.surfaceId)
  );
}

function UnsentComment({ kind, body, discard }: {
  kind: "reply" | "comment";
  body: string;
  discard: () => void;
}) {
  return (
    <VStack gap={2}>
      <Text as="p" type="supporting" role="alert">
        The document changed. Copy any text you want to keep before starting a new {kind}.
      </Text>
      <TextArea label={`Unsent ${kind}`} value={body} isReadOnly rows={2} />
      <Button variant="ghost" size="sm" label={`Discard ${kind}`} onClick={discard} />
    </VStack>
  );
}

function revealConfirmation(node: HTMLDivElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function LiveDocumentView({
  threadId,
  element,
  onRefreshWorkspace,
  onSteer,
  agentBusy = false,
}: LiveDocumentViewProps) {
  const host = useAgentHost();
  const appToast = useAppToast();

  // Show an action's result while its workspace refresh is pending. A reused
  // slug can restart at v1, so only supersede a known older workspace surface.
  const [optimisticDoc, setOptimisticDoc] = useState<(DocumentSnapshot & { sourceSurfaceId: string }) | null>(null);
  const incomingDoc = useMemo(() => element.document && {
    ...element.document, surfaceId: element.surfaceId, earlierIds: element.earlierIds ?? [],
  }, [element]);
  const showOptimistic = optimisticDoc && incomingDoc?.documentId === optimisticDoc.documentId &&
    (element.surfaceId === optimisticDoc.sourceSurfaceId || optimisticDoc.earlierIds.includes(element.surfaceId));
  const doc = showOptimistic ? optimisticDoc : incomingDoc;
  if (optimisticDoc && !showOptimistic) setOptimisticDoc(null);

  const latestElement = useRef(element);
  useEffect(() => { latestElement.current = element; }, [element]);

  const showUpdate = (previous: DocumentSnapshot, result: { document: LiveDocumentPayload; surfaceId: string }) => {
    const next = {
      ...result.document, surfaceId: result.surfaceId,
      earlierIds: [previous.surfaceId, ...previous.earlierIds].slice(0, LIVE_DOC_LIMITS.versionsMax),
    };
    setOptimisticDoc({ ...next, sourceSurfaceId: element.surfaceId });
    return next;
  };

  const [mode, setMode] = useState<DocMode>("review");
  const [commentsOpen, setCommentsOpen] = useState(true);
  const [commentFilter, setCommentFilter] = useState<CommentFilter>("open");
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);

  // Direct editor state, tracked against the revision it was seeded from (no setState-in-effect).
  const [draftBase, setDraftBase] = useState<DocumentSnapshot | null>(doc);
  const [draftTitle, setDraftTitle] = useState(doc?.title ?? element.title);
  const [draftContent, setDraftContent] = useState(doc?.content ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ message: string; conflict?: boolean } | null>(null);

  // Selection-to-comment state
  const paperRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ surfaceId: string; text: string } | null>(null);
  const selectedQuote = selection && selection.surfaceId === doc?.surfaceId ? selection.text : null;

  // Comment composer state
  const [composerSource, setComposerSource] = useState<DocumentSnapshot | null>(null);
  const [composerQuote, setComposerQuote] = useState<string | null>(null);
  const [composerBody, setComposerBody] = useState("");
  const composerOpen = !!(doc && composerSource && includesRevision(doc, composerSource) &&
    (!composerQuote || composerSource.content === doc.content));
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  // Reply composer state
  const [replyTarget, setReplyTarget] = useState<{ source: DocumentSnapshot; comment: LiveDocumentComment } | null>(null);
  const [replyBody, setReplyBody] = useState("");
  // An id like c-1 can be reissued after deletion. Only follow a refresh
  // if it kept the same comment on this document's own revision chain.
  const original = replyTarget?.comment;
  const replyingTo = doc && replyTarget && original && includesRevision(doc, replyTarget.source)
    ? doc.comments.find((c) => c.id === original.id && c.createdAt === original.createdAt &&
        c.author === original.author && c.body === original.body && c.quote === original.quote)?.id
    : null;

  // History state
  const [history, setHistory] = useState<{ surfaceId: string; versions: LiveDocumentVersionSummary[] | null } | null>(null);
  const versions = history?.surfaceId === doc?.surfaceId ? history?.versions : undefined;
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // Toolbar action states
  const [copied, setCopied] = useState(false);
  const [promotionKey, setPromotionKey] = useState<string | null>(null);
  const promotionTrigger = useRef<HTMLButtonElement>(null);
  const [promoting, setPromoting] = useState(false);

  const resetDraft = (source: DocumentSnapshot, clearError = true) => {
    setDraftBase(source);
    setDraftTitle(source.title);
    setDraftContent(source.content);
    if (clearError) setSaveError(null);
  };

  // Compare the draft with its original text, never with a newly arrived
  // revision. Review and History show saved content without losing the draft.
  const isDirty = draftBase !== null && (draftTitle !== draftBase.title || draftContent !== draftBase.content);
  let conflictDoc: DocumentSnapshot | null = null;
  if (doc && (doc.documentId !== draftBase?.documentId || doc.surfaceId !== draftBase.surfaceId || doc.docRev !== draftBase.docRev)) {
    if (doc.documentId !== draftBase?.documentId) {
      resetDraft(doc);
    } else if (!isDirty) {
      resetDraft(doc, false);
    } else if (doc.docRev <= draftBase.docRev || !doc.earlierIds.includes(draftBase.surfaceId)) {
      // Even identical text in a replacement belongs to a different document.
      conflictDoc = doc;
    } else if (doc.title === draftTitle && doc.content === draftContent) {
      resetDraft(doc, false);
    } else if (doc.title === draftBase.title && doc.content === draftBase.content) {
      // A comment alone advances the revision without changing either editable field.
      setDraftBase(doc);
    } else {
      conflictDoc = doc;
    }
  }

  const canPromote = doc?.docKind === "resume" && !!threadId && !isDirty && !saving && !restoringId;
  const currentDocKey = doc ? `${doc.documentId}:${doc.docRev}:${doc.surfaceId}` : null;
  if (promotionKey && (!canPromote || currentDocKey !== promotionKey)) setPromotionKey(null);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const blocks = useMemo(() => (doc ? parseMarkdownBlocks(doc.content) : []), [doc]);

  const documentId = doc?.documentId;
  const surfaceId = doc?.surfaceId;
  useEffect(() => {
    if (mode !== "history" || !threadId || !surfaceId || !documentId) return;
    let active = true;
    // A reload can replace the document while its old list is still in flight.
    void host.listLiveDocumentVersions(threadId, documentId).then((list) => {
      if (!active) return;
      setHistory({ surfaceId, versions: list.length && list[0].surfaceId !== surfaceId ? null : list });
    }, () => {
      if (active) setHistory({ surfaceId, versions: null });
    });
    return () => { active = false; };
  }, [host, threadId, documentId, surfaceId, mode]);

  const switchMode = (next: DocMode) => {
    setMode(next);
    setSelection(null);
    if (next === "history" && mode !== next) {
      setHistory(null);
      setExpandedVersionId(null);
    }
  };

  // Capture text selection inside the formatted document paper
  const handleSelectionCheck = () => {
    if (mode !== "review" || !paperRef.current || !doc) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!paperRef.current.contains(range.commonAncestorContainer)) return;
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length >= 2 && text.length <= LIVE_DOC_LIMITS.quoteMax) {
      setSelection({ surfaceId: doc.surfaceId, text });
    }
  };

  const openCommentOnSelection = (quote: string | null) => {
    if (!doc || composerSource) return;
    setCommentsOpen(true);
    setComposerQuote(quote);
    setComposerSource(doc);
    setCommentError(null);
    setSelection(null);
  };

  const discardComment = () => {
    setComposerSource(null);
    setComposerQuote(null);
    setComposerBody("");
    setCommentError(null);
  };

  const discardReply = () => {
    setReplyTarget(null);
    setReplyBody("");
    setCommentError(null);
  };

  const saveDirectEdit = async (opts?: { overwrite?: boolean; askReview?: boolean }) => {
    if (!threadId || !doc || !draftBase || saving || restoringId || (conflictDoc && !opts?.overwrite)) return;
    // An explicit overwrite is limited to the exact surface in the warning.
    const expected = opts?.overwrite && conflictDoc ? conflictDoc : draftBase;
    const changed = {
      conflict: true,
      message: opts?.askReview
        ? "The document changed. The assistant was not asked. Review the latest version and try again."
        : "Your edits were not saved. Review the latest version and try again.",
    };
    setSaving(true);
    setSaveError(null);
    try {
      const res = await host.saveLiveDocument(threadId, {
        documentId: doc.documentId,
        title: draftTitle,
        content: draftContent,
        expectedDocRev: expected.docRev,
        expectedSurfaceId: expected.surfaceId,
      });
      if (!res.ok) {
        if (res.reason === "conflict") {
          setOptimisticDoc({
            ...res.currentDocument, surfaceId: res.currentSurfaceId, earlierIds: res.currentEarlierIds,
            sourceSurfaceId: element.surfaceId,
          });
          setSaveError(changed);
        } else {
          setSaveError({ message: res.message });
        }
        return;
      }
      // A replacement can arrive while the request is pending. A late success
      // for the old document must not discard the draft or steer the new one.
      const stillCurrent = () => latestElement.current.surfaceId === element.surfaceId ||
        latestElement.current.surfaceId === expected.surfaceId || latestElement.current.surfaceId === res.surfaceId;
      if (!stillCurrent()) {
        setSaveError(changed);
        return;
      }
      resetDraft(showUpdate(expected, res));
      appToast.info("Saved changes to live document.");
      const applied = await onRefreshWorkspace?.(opts?.askReview ? res.surfaceId : undefined);
      if (opts?.askReview && onSteer) {
        if (applied === false || !stillCurrent()) {
          setSaveError({ message: "Your edit was saved, but the latest version could not be confirmed. The assistant was not asked." });
          return;
        }
        onSteer(`I just edited "${res.document.title}" (documentId: ${res.document.documentId}). Please review my latest changes and share feedback or comments.`);
      }
    } catch {
      setSaveError({ message: "Could not save changes. Try again." });
    } finally {
      setSaving(false);
    }
  };

  const handleEditorKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (isDirty && !saving) void saveDirectEdit();
    }
  };

  const postComment = async () => {
    if (!threadId || !doc || !composerOpen || commentBusy) return;
    const body = composerBody.trim();
    if (!body) {
      setCommentError("Write a comment before posting.");
      return;
    }
    setCommentBusy(true);
    setCommentError(null);
    try {
      const res = await host.commentLiveDocument(threadId, {
        documentId: doc.documentId,
        expectedSurfaceId: doc.surfaceId,
        action: "add",
        ...(composerQuote ? { quote: composerQuote } : {}),
        body,
      });
      if (!res.ok) {
        setCommentError(res.message);
        return;
      }
      showUpdate(doc, res);
      discardComment();
      if (res.commentId) setActiveCommentId(res.commentId);
      setCommentFilter("open");
      await onRefreshWorkspace?.();
    } catch {
      setCommentError("Could not post comment. Try again.");
    } finally {
      setCommentBusy(false);
    }
  };

  const postReply = async (commentId: string) => {
    if (!threadId || !doc || commentId !== replyingTo || commentBusy) return;
    const body = replyBody.trim();
    if (!body) return;
    setCommentBusy(true);
    setCommentError(null);
    try {
      const res = await host.commentLiveDocument(threadId, {
        documentId: doc.documentId,
        expectedSurfaceId: doc.surfaceId,
        action: "reply",
        commentId,
        body,
      });
      if (!res.ok) {
        setCommentError(res.message);
        return;
      }
      showUpdate(doc, res);
      discardReply();
      await onRefreshWorkspace?.();
    } catch {
      setCommentError("Could not post reply. Try again.");
    } finally {
      setCommentBusy(false);
    }
  };

  const mutateComment = async (action: "resolve" | "reopen" | "delete", commentId: string) => {
    if (!threadId || !doc || commentBusy) return;
    setCommentBusy(true);
    setCommentError(null);
    try {
      const res = await host.commentLiveDocument(threadId, {
        documentId: doc.documentId,
        expectedSurfaceId: doc.surfaceId,
        action,
        commentId,
      });
      if (!res.ok) {
        setCommentError(res.message);
        return;
      }
      showUpdate(doc, res);
      if (action === "delete" && activeCommentId === commentId) setActiveCommentId(null);
      await onRefreshWorkspace?.();
    } catch {
      setCommentError("Could not update comment. Try again.");
    } finally {
      setCommentBusy(false);
    }
  };

  const restoreVersion = async (targetSurfaceId: string) => {
    if (!threadId || !doc || restoringId || isDirty || saving) return;
    setRestoringId(targetSurfaceId);
    try {
      const res = await host.restoreLiveDocumentVersion(threadId, doc.documentId, targetSurfaceId, doc.surfaceId);
      if (!res.ok) {
        appToast.error("message" in res ? res.message : "Could not restore version.");
        return;
      }
      resetDraft(showUpdate(doc, res));
      setMode("review");
      appToast.info(`Restored version as v${res.document.docRev}.`);
      await onRefreshWorkspace?.();
    } catch {
      appToast.error("Could not restore version. Try again.");
    } finally {
      setRestoringId(null);
    }
  };

  const copyMarkdown = async () => {
    if (!doc) return;
    try {
      await navigator.clipboard.writeText(doc.content);
      setCopied(true);
    } catch {
      appToast.error("Could not copy to clipboard.");
    }
  };

  const downloadMarkdown = () => {
    if (!doc) return;
    const blob = new Blob([doc.content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = markdownFilename(doc.title, doc.documentId);
    a.click();
    URL.revokeObjectURL(url);
  };

  const promoteToProfileResume = async () => {
    if (!threadId || !doc || promoting || !canPromote || promotionKey !== currentDocKey) return;
    setPromoting(true);
    try {
      const res = await host.saveLiveDocumentAsProfileResume(threadId, doc.documentId, doc.docRev, doc.surfaceId);
      setPromotionKey(null);
      if (!res.ok) {
        appToast.error(res.message);
        return;
      }
      appToast.info(res.changed ? "Saved as your profile résumé (previous version archived)." : "Your profile résumé already matches this version.");
    } catch {
      appToast.error("Could not update your profile résumé.");
    } finally {
      setPromoting(false);
    }
  };

  if (!doc) {
    return (
      <div className="agent-view" data-view data-live-document={element.id}>
        <Card padding={4} className="agent-view-card">
          <Heading level={3}>{element.title}</Heading>
          <Text as="p" color="secondary">
            This live document could not be loaded.
          </Text>
        </Card>
      </div>
    );
  }

  const openCount = openCommentsCount(doc);
  const resolvedCount = doc.comments.length - openCount;
  const visibleComments = doc.comments.filter((c) =>
    commentFilter === "all" ? true : commentFilter === "open" ? c.status === "open" : c.status === "resolved",
  );
  const canPersist = threadId !== null;
  const commentAlert = commentError && (
    <Text as="p" type="supporting" className="live-doc__error" role="alert">
      {commentError}
    </Text>
  );

  return (
    <div className="agent-view" data-view data-live-document={doc.documentId}>
      <Card padding={4} className="agent-view-card">
        <div className="live-doc">
          {/* Header */}
          <div className="live-doc__header">
            <div className="live-doc__title-row">
              <Badge label={docKindLabel(doc.docKind)} variant="info" />
              <Heading level={3} className="live-doc__title">
                {doc.title}
              </Heading>
              <Badge label={`v${doc.docRev}`} variant="neutral" />
              {isDirty && <Badge label="Unsaved edits" variant="warning" />}
            </div>

            <div className="live-doc__meta">
              <Text as="span" type="supporting" color="secondary">
                {doc.updatedBy === "user" ? "Edited by you" : "Edited by assistant"}
                {doc.changeSummary ? ` · ${doc.changeSummary}` : ""}
              </Text>
              {doc.jobId && <Badge label="Tailored for job" variant="teal" />}
            </div>

            <div className="live-doc__toolbar">
              <SegmentedControl
                label="Live document mode"
                value={mode}
                onChange={(v) => switchMode(v as DocMode)}
              >
                <SegmentedControlItem value="review" label="Review" icon={<Icon icon={FileText} size="sm" />} />
                <SegmentedControlItem value="edit" label="Edit" icon={<Icon icon={Pencil} size="sm" />} />
                <SegmentedControlItem value="history" label="History" icon={<Icon icon={History} size="sm" />} />
              </SegmentedControl>

              <div className="live-doc__toolbar-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  label={copied ? "Copied" : "Copy"}
                  icon={<Icon icon={copied ? Check : Copy} size="sm" />}
                  onClick={() => void copyMarkdown()}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  label="Download .md"
                  icon={<Icon icon={Download} size="sm" />}
                  onClick={downloadMarkdown}
                />
                {doc.docKind === "resume" && canPersist && (
                  <Button
                    variant="secondary"
                    size="sm"
                    label="Use as profile résumé"
                    ref={promotionTrigger}
                    aria-expanded={!!promotionKey}
                    isDisabled={!canPromote || promoting}
                    onClick={() => setPromotionKey(promotionKey ? null : currentDocKey)}
                  />
                )}
                {mode !== "history" && (
                  <Button
                    variant={commentsOpen ? "primary" : "secondary"}
                    size="sm"
                    label={`Comments (${openCount})`}
                    icon={<Icon icon={MessageSquare} size="sm" />}
                    onClick={() => setCommentsOpen((v) => !v)}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Inline confirm strip for promoting to profile résumé */}
          {promotionKey && (
            <div className="live-doc__banner" role="region" aria-label="Confirm profile résumé replacement" tabIndex={-1} ref={revealConfirmation}>
              <Text as="p" type="supporting" className="live-doc__banner-text">
                Replace your Rolefit profile résumé with this live document? Your current résumé will be kept in version history.
              </Text>
              <HStack gap={2} wrap="wrap">
                <Button
                  variant="primary"
                  size="sm"
                  label="Confirm replacement"
                  isLoading={promoting}
                  isDisabled={promoting}
                  onClick={() => void promoteToProfileResume()}
                />
                <Button variant="ghost" size="sm" label="Cancel" isDisabled={promoting} onClick={() => {
                  setPromotionKey(null);
                  promotionTrigger.current?.focus();
                }} />
              </HStack>
            </div>
          )}

          {/* Selection-to-comment banner in Review mode */}
          {mode === "review" && selectedQuote && canPersist && (
            <div className="live-doc__banner" data-testid="live-doc-selection-bar" role="region" aria-label="Selected text actions">
              <Text as="p" type="supporting" className="live-doc__banner-text">
                Selected: “{selectedQuote.length > 100 ? `${selectedQuote.slice(0, 100)}…` : selectedQuote}”
              </Text>
              <HStack gap={2} wrap="wrap">
                <Button
                  variant="primary"
                  size="sm"
                  label="Comment on selection"
                  isDisabled={!!composerSource || commentBusy}
                  icon={<Icon icon={MessageSquarePlus} size="sm" />}
                  onClick={() => openCommentOnSelection(selectedQuote)}
                />
                <Button variant="ghost" size="sm" label="Dismiss" onClick={() => setSelection(null)} />
              </HStack>
            </div>
          )}

          {/* Main Body */}
          {mode === "history" ? (
            <div className="live-doc__versions" data-testid="live-doc-history">
              {versions === undefined && canPersist ? (
                <Text as="p" color="secondary">
                  Loading version history…
                </Text>
              ) : versions === null ? (
                <Text as="p" className="live-doc__error" role="alert">
                  Could not confirm the latest versions. Reopen History to try again.
                </Text>
              ) : !versions || versions.length === 0 ? (
                <Text as="p" color="secondary">
                  No earlier versions recorded yet.
                </Text>
              ) : (
                versions.map((v) => {
                  const isCurrent = v.surfaceId === doc.surfaceId;
                  const expanded = expandedVersionId === v.surfaceId;
                  return (
                    <div key={v.surfaceId} className="live-doc__version-card">
                      <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
                        <HStack gap={2} wrap="wrap" vAlign="center">
                          <Badge label={`v${v.docRev}`} variant={isCurrent ? "info" : "neutral"} />
                          <Badge label={v.updatedBy === "user" ? "You" : "Assistant"} variant="neutral" />
                          {isCurrent && <Badge label="Current" variant="success" />}
                          <Text as="span" type="supporting" weight="semibold">
                            {v.changeSummary ?? v.title}
                          </Text>
                        </HStack>
                        <HStack gap={2} wrap="wrap" vAlign="center">
                          <Text as="span" type="supporting" color="secondary">
                            {formatShortTime(v.updatedAt)}
                          </Text>
                          <Button
                            variant="ghost"
                            size="sm"
                            label={expanded ? "Hide preview" : "Preview"}
                            onClick={() => setExpandedVersionId(expanded ? null : v.surfaceId)}
                          />
                          {!isCurrent && canPersist && (
                            <Button
                              variant="secondary"
                              size="sm"
                              label="Restore"
                              icon={<Icon icon={RotateCcw} size="sm" />}
                              isLoading={restoringId === v.surfaceId}
                              isDisabled={restoringId !== null || isDirty || saving}
                              onClick={() => void restoreVersion(v.surfaceId)}
                            />
                          )}
                        </HStack>
                      </HStack>
                      {expanded && (
                        <pre className="live-doc__version-preview" role="region" aria-label={`${v.title}, version ${v.docRev} preview`} tabIndex={0}>
                          {v.content}
                        </pre>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="live-doc__body" data-comments-open={commentsOpen ? "true" : "false"}>
              {/* Left / Primary: Formatted Review Paper OR Direct Markdown Editor */}
              {mode === "review" ? (
                <div
                  ref={paperRef}
                  className="live-doc__paper"
                  data-testid="live-doc-paper"
                  onMouseUp={handleSelectionCheck}
                  onKeyUp={handleSelectionCheck}
                >
                  {blocks.map((block, i) => {
                    if (block.kind === "hr") return <Divider key={i} />;
                    if (block.kind === "ul") {
                      return (
                        <ul key={i} className="live-doc__list">
                          {block.items.map((item, j) => {
                            const { nodes, matchedCommentIds } = renderTextWithHighlights(item, doc.comments, activeCommentId);
                            const focused = activeCommentId !== null && matchedCommentIds.includes(activeCommentId);
                            return (
                              <li key={j} className="live-doc__list-item" data-focused={focused ? "true" : undefined}>
                                <span>{nodes}</span>
                                {matchedCommentIds.length > 0 && (
                                  <span className="live-doc__block-pins">
                                    {matchedCommentIds.map((cid) => (
                                      <Button
                                        key={cid}
                                        variant={activeCommentId === cid ? "primary" : "ghost"}
                                        size="sm"
                                        label={`Comment ${cid}`}
                                        icon={<Icon icon={MessageSquare} size="sm" />}
                                        onClick={() => {
                                          setActiveCommentId(cid);
                                          setCommentsOpen(true);
                                          setCommentFilter("open");
                                        }}
                                      />
                                    ))}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      );
                    }
                    const { nodes, matchedCommentIds } = renderTextWithHighlights(block.text, doc.comments, activeCommentId);
                    const focused = activeCommentId !== null && matchedCommentIds.includes(activeCommentId);
                    return (
                      <div key={i} className="live-doc__block" data-focused={focused ? "true" : undefined}>
                        {block.kind === "h1" ? (
                          <Heading level={2} className="live-doc__h1">
                            {nodes}
                          </Heading>
                        ) : block.kind === "h2" ? (
                          <Heading level={3} className="live-doc__h2">
                            {nodes}
                          </Heading>
                        ) : block.kind === "h3" ? (
                          <Heading level={4} className="live-doc__h3">
                            {nodes}
                          </Heading>
                        ) : (
                          <Text as="p" className="live-doc__p">
                            {nodes}
                          </Text>
                        )}
                        {matchedCommentIds.length > 0 && (
                          <div className="live-doc__block-pins">
                            {matchedCommentIds.map((cid) => (
                              <Button
                                key={cid}
                                variant={activeCommentId === cid ? "primary" : "ghost"}
                                size="sm"
                                label={`Comment ${cid}`}
                                icon={<Icon icon={MessageSquare} size="sm" />}
                                onClick={() => {
                                  setActiveCommentId(cid);
                                  setCommentsOpen(true);
                                  setCommentFilter("open");
                                }}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {canPersist && (
                    <Text as="p" type="supporting" color="secondary">
                      Tip: Select any text above to leave an inline comment, or switch to Edit to modify directly.
                    </Text>
                  )}
                </div>
              ) : (
                <div className="live-doc__editor" data-testid="live-doc-editor" onKeyDown={handleEditorKeyDown}>
                  {conflictDoc && (
                    <div key={conflictDoc.surfaceId} className="live-doc__banner" data-tone="warning" role="alert">
                      <Text as="p" type="supporting" className="live-doc__banner-text">
                        {draftBase && !conflictDoc.earlierIds.includes(draftBase.surfaceId)
                          ? "This document may have been replaced. Review the latest version before overwriting it."
                          : `The document moved to v${conflictDoc.docRev} (${conflictDoc.updatedBy === "agent" ? "edited by assistant" : "updated elsewhere"}) while you were editing.`}
                      </Text>
                      <HStack gap={2} wrap="wrap">
                        <Button
                          variant="secondary"
                          size="sm"
                          label="Load latest"
                          isDisabled={saving}
                          onClick={() => resetDraft(doc)}
                        />
                        <Button
                          variant="primary"
                          size="sm"
                          label="Save my version anyway"
                          isLoading={saving}
                          onClick={() => void saveDirectEdit({ overwrite: true })}
                        />
                      </HStack>
                    </div>
                  )}

                  <TextInput
                    label="Document title"
                    value={draftTitle}
                    onChange={setDraftTitle}
                    isDisabled={!canPersist || saving || !!restoringId}
                  />

                  <TextArea
                    label="Document content (Markdown)"
                    value={draftContent}
                    onChange={setDraftContent}
                    rows={20}
                    isDisabled={!canPersist || saving || !!restoringId}
                    description="Use # for your name, ## for sections, ### for roles, and - for bullet points. Press Cmd/Ctrl+S to save."
                  />

                  {saveError && !(saveError.conflict && conflictDoc) && (
                    <Text as="p" type="supporting" className="live-doc__error" role="alert">
                      {saveError.message}
                    </Text>
                  )}

                  <div className="live-doc__editor-footer">
                    <Text as="span" type="supporting" color="secondary">
                      {isDirty ? "Unsaved changes" : `Saved · v${doc.docRev}`}
                    </Text>
                    <HStack gap={2} wrap="wrap">
                      <Button
                        variant="ghost"
                        size="sm"
                        label="Discard"
                        isDisabled={!isDirty || saving}
                        onClick={() => resetDraft(doc)}
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        label="Save"
                        icon={<Icon icon={Save} size="sm" />}
                        isLoading={saving}
                        isDisabled={!canPersist || !isDirty || saving || !!conflictDoc || !!restoringId}
                        onClick={() => void saveDirectEdit()}
                      />
                      {onSteer && (
                        <Button
                          variant="secondary"
                          size="sm"
                          label="Save & ask assistant"
                          icon={<Icon icon={Sparkles} size="sm" />}
                          isDisabled={!canPersist || saving || agentBusy || !!conflictDoc || !!restoringId}
                          onClick={() => void saveDirectEdit({ askReview: true })}
                        />
                      )}
                    </HStack>
                  </div>
                </div>
              )}

              {/* Right / Secondary: Comments Panel */}
              {commentsOpen && (
                <aside className="live-doc__comments" aria-label="Document comments" data-testid="live-doc-comments">
                  <div className="live-doc__comments-head">
                    <Heading level={4}>Comments</Heading>
                    {canPersist && (
                      <Button
                        variant="secondary"
                        size="sm"
                        label="Add comment"
                        isDisabled={!!composerSource || commentBusy}
                        icon={<Icon icon={MessageSquarePlus} size="sm" />}
                        onClick={() => openCommentOnSelection(null)}
                      />
                    )}
                  </div>

                  <SegmentedControl
                    label="Filter comments"
                    value={commentFilter}
                    onChange={(v) => setCommentFilter(v as CommentFilter)}
                  >
                    <SegmentedControlItem value="open" label={`Open (${openCount})`} />
                    <SegmentedControlItem value="resolved" label={`Resolved (${resolvedCount})`} />
                    <SegmentedControlItem value="all" label={`All (${doc.comments.length})`} />
                  </SegmentedControl>

                  {openCount > 0 && onSteer && (
                    <Button
                      variant="secondary"
                      size="sm"
                      width="100%"
                      className="live-doc__ask-all"
                      label={`Ask assistant to address open comments (${openCount})`}
                      icon={<Icon icon={Sparkles} size="sm" />}
                      isDisabled={agentBusy}
                      onClick={() =>
                        onSteer(
                          `Please read "${doc.title}" (documentId: ${doc.documentId}) and address all open comments, updating the document and resolving the comments you handle.`,
                        )
                      }
                    />
                  )}

                  {!composerOpen && commentAlert}
                  {composerSource && !composerOpen && (
                    <UnsentComment kind="comment" body={composerBody} discard={discardComment} />
                  )}
                  {replyTarget && !replyingTo && (
                    <UnsentComment kind="reply" body={replyBody} discard={discardReply} />
                  )}
                  {composerOpen && (
                    <div className="live-doc__composer" data-testid="live-doc-comment-composer">
                      {composerQuote && (
                        <VStack gap={1}>
                          <blockquote className="live-doc__quote">
                            <Text as="span" type="supporting">
                              “{composerQuote}”
                            </Text>
                          </blockquote>
                          <Button variant="ghost" size="sm" label="Remove quote" onClick={() => setComposerQuote(null)} />
                        </VStack>
                      )}
                      <TextArea
                        label="New comment"
                        placeholder="Ask for a rewrite, suggest stronger metrics, or leave a note for the assistant…"
                        value={composerBody}
                        onChange={setComposerBody}
                        rows={3}
                        isDisabled={commentBusy}
                      />
                      {commentAlert}
                      <HStack gap={2} justify="end">
                        <Button
                          variant="ghost"
                          size="sm"
                          label="Cancel"
                          isDisabled={commentBusy}
                          onClick={discardComment}
                        />
                        <Button
                          variant="primary"
                          size="sm"
                          label="Post comment"
                          isLoading={commentBusy}
                          isDisabled={commentBusy || composerBody.trim() === ""}
                          onClick={() => void postComment()}
                        />
                      </HStack>
                    </div>
                  )}

                  {visibleComments.length === 0 ? (
                    <Text as="p" type="supporting" color="secondary">
                      {commentFilter === "open"
                        ? "No open comments. Select text in the document or click Add comment to start a thread."
                        : commentFilter === "resolved"
                          ? "No resolved comments yet."
                          : "No comments yet."}
                    </Text>
                  ) : (
                    <VStack gap={2}>
                      {visibleComments.map((c) => {
                        const active = activeCommentId === c.id;
                        const quoteStillMatches = c.quote ? quoteExistsInDocument(doc.content, c.quote) : true;
                        const isReplying = replyingTo === c.id;
                        return (
                          <div
                            key={c.id}
                            className="live-doc__comment-card"
                            data-comment-card={c.id}
                            data-active={active ? "true" : undefined}
                            data-resolved={c.status === "resolved" ? "true" : undefined}
                          >
                            <HStack gap={2} justify="between" vAlign="center" wrap="wrap">
                              <HStack gap={1} vAlign="center">
                                <Icon icon={c.author === "agent" ? Sparkles : User} size="sm" />
                                <Text as="span" type="supporting" weight="semibold">
                                  {c.author === "agent" ? "Assistant" : "You"}
                                </Text>
                                <Text as="span" type="supporting" color="secondary">
                                  #{c.id}
                                </Text>
                              </HStack>
                              <HStack gap={1} vAlign="center">
                                {c.status === "resolved" && <Badge label="Resolved" variant="success" />}
                                <Text as="span" type="supporting" color="secondary">
                                  {formatShortTime(c.createdAt)}
                                </Text>
                              </HStack>
                            </HStack>

                            {c.quote && (
                              <blockquote className="live-doc__quote">
                                <Text as="span" type="supporting">
                                  “{c.quote}”
                                </Text>
                                {!quoteStillMatches && (
                                  <Text as="p" type="supporting" color="secondary">
                                    Text changed since this comment was left
                                  </Text>
                                )}
                              </blockquote>
                            )}

                            <Text as="p" type="supporting">
                              {c.body}
                            </Text>

                            {c.replies.length > 0 && (
                              <div className="live-doc__replies">
                                {c.replies.map((r) => (
                                  <div key={r.id} className="live-doc__reply">
                                    <HStack gap={1} vAlign="center">
                                      <Icon icon={r.author === "agent" ? Sparkles : User} size="sm" />
                                      <Text as="span" type="supporting" weight="semibold">
                                        {r.author === "agent" ? "Assistant" : "You"}
                                      </Text>
                                    </HStack>
                                    <Text as="p" type="supporting">
                                      {r.body}
                                    </Text>
                                  </div>
                                ))}
                              </div>
                            )}

                            {isReplying && (
                              <VStack gap={2}>
                                <TextArea
                                  label={`Reply to ${c.id}`}
                                  placeholder="Write a reply…"
                                  value={replyBody}
                                  onChange={setReplyBody}
                                  rows={2}
                                  isDisabled={commentBusy}
                                />
                                <HStack gap={2} justify="end">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    label="Cancel"
                                    isDisabled={commentBusy}
                                    onClick={discardReply}
                                  />
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    label="Post reply"
                                    isLoading={commentBusy}
                                    isDisabled={commentBusy || replyBody.trim() === ""}
                                    onClick={() => void postReply(c.id)}
                                  />
                                </HStack>
                              </VStack>
                            )}

                            <HStack gap={1} wrap="wrap">
                              {c.quote && quoteStillMatches && mode === "review" && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  label={active ? "Highlighted" : "Locate"}
                                  onClick={() => setActiveCommentId(active ? null : c.id)}
                                />
                              )}
                              {canPersist && !isReplying && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  label="Reply"
                                  isDisabled={!!replyTarget || commentBusy}
                                  onClick={() => {
                                    setReplyTarget({ source: doc, comment: c });
                                    setReplyBody("");
                                  }}
                                />
                              )}
                              {c.status === "open" && onSteer && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  label="Ask assistant"
                                  icon={<Icon icon={Sparkles} size="sm" />}
                                  isDisabled={agentBusy}
                                  onClick={() =>
                                    onSteer(
                                      `Please address comment ${c.id} on "${doc.title}" (documentId: ${doc.documentId}): "${c.body.slice(0, 160)}"`,
                                    )
                                  }
                                />
                              )}
                              {canPersist && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  label={c.status === "open" ? "Resolve" : "Reopen"}
                                  icon={<Icon icon={c.status === "open" ? CheckCircle2 : RotateCcw} size="sm" />}
                                  isDisabled={commentBusy}
                                  onClick={() => void mutateComment(c.status === "open" ? "resolve" : "reopen", c.id)}
                                />
                              )}
                              {canPersist && c.author === "user" && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  label="Delete"
                                  icon={<Icon icon={Trash2} size="sm" />}
                                  isDisabled={commentBusy}
                                  onClick={() => void mutateComment("delete", c.id)}
                                />
                              )}
                            </HStack>
                          </div>
                        );
                      })}
                    </VStack>
                  )}
                </aside>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
