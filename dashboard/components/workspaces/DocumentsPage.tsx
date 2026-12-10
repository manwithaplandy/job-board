"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { Upload } from "lucide-react";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import {
  deleteDocumentAction,
  readGeneratedDocumentAction,
  restoreResumeVersionAction,
  useAsResumeAction as replaceResumeWithDocument,
  type DocumentActionResult,
} from "@/app/actions/documents";
import { Announce, ArmedButton, DetailDisclosure, StableLabel } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { JobLink } from "@/components/workspaces/JobLink";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { EmptyLine, MetaLine, RowActions, RowCard, SectionTitle } from "@/components/workspaces/WorkspaceParts";
import { useRestoreFocus } from "@/components/workspaces/useRestoreFocus";
import { downloadCoverLetterPdf, downloadResumePdf } from "@/lib/rolefit/documentDownload";
import { composeResumeText } from "@/lib/rolefit/resumeText";
import type { GeneratedDocument, GeneratedDocuments } from "@/lib/workspaces/generatedDocuments";
import type { ResumeVersion } from "@/lib/workspaces/resumeVersions";
import type { DocumentMeta } from "@/lib/workspaces/types";
import { UPLOAD_ACCEPT, UPLOAD_FAILED, uploadErrorMessage } from "@/lib/uploadMessages";

const EXTRACTION: Record<DocumentMeta["extraction"], { label: string; variant: "success" | "warning" | "error"; note: string | null }> = {
  ok: { label: "Text read", variant: "success", note: null },
  empty: { label: "No readable text", variant: "warning", note: "This file had no readable text, so it cannot be used as your résumé." },
  failed: { label: "Text could not be read", variant: "error", note: "Its text could not be read, so it cannot be used as your résumé." },
};

const VERSION_SOURCE: Record<ResumeVersion["source"], string> = {
  upload: "Replaced when you used an upload",
  agent: "Replaced by the agent",
  restore: "Replaced by a restore",
};

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const day = (iso: string) => iso.slice(0, 10);

const DOCUMENT_LABEL = { resume: "résumé", cover: "cover letter" } as const;
type DocumentKind = keyof typeof DOCUMENT_LABEL;
const COPY_LABELS = ["Copy", "Copied"] as const;

/** How long the Copy button reads "Copied" before it resets. */
const COPIED_RESET_MS = 2_000;

/**
 * One job's generated documents. The list carries only whether each exists, so the
 * documents are read when the user first opens one, then shown as text with Download PDF
 * and Copy. The parent keys this row by job and prepared time, so a regenerated document
 * is read again rather than served from this row's state.
 */
function GeneratedRow({ g }: { g: GeneratedDocuments }) {
  const readGeneratedDocument = useWorkspaceActions().readGeneratedDocument ?? readGeneratedDocumentAction;
  const [open, setOpen] = useState<DocumentKind | null>(null);
  const [loaded, setLoaded] = useState<GeneratedDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (copy !== "copied") return;
    const t = setTimeout(() => setCopy("idle"), COPIED_RESET_MS);
    return () => clearTimeout(t);
  }, [copy]);

  const toggle = async (kind: DocumentKind) => {
    setCopy("idle");
    if (open === kind) {
      setOpen(null);
      return;
    }
    setOpen(kind);
    if (loaded || loading) return;
    setLoading(true);
    setError(null);
    try {
      const out = await readGeneratedDocument(g.job.jobId);
      if (out.ok) setLoaded(out.document);
      else setError(out.message);
    } catch {
      setError("That document could not be opened. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const text = !loaded || !open ? null : open === "resume" ? (loaded.resume ? composeResumeText(loaded.resume) : null) : loaded.coverText;
  const download = async () => {
    if (!loaded || text === null) return;
    if (open === "resume" && loaded.resume) await downloadResumePdf(g.job, loaded.resume);
    else await downloadCoverLetterPdf(g.job, text);
  };
  const copyText = async () => {
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };
  const kinds: DocumentKind[] = [...(g.resume ? (["resume"] as const) : []), ...(g.cover ? (["cover"] as const) : [])];
  const panelId = `ws-generated-${g.job.jobId}`;
  const copyLabel = copy === "copied" ? "Copied" : "Copy";

  return (
    <div role="listitem">
      <Card padding={4}>
        <VStack gap={3}>
          <HStack gap={3} align="start">
            <StackItem size="fill">
              <VStack gap={1} className="workspace-plain-text">
                <JobLink url={g.job.url}>{g.job.title}</JobLink>
                <MetaLine>
                  {g.job.company} · Prepared <time dateTime={g.preparedAt}>{day(g.preparedAt)}</time>
                  {g.status === "applied" ? " · Applied" : ""}
                </MetaLine>
              </VStack>
            </StackItem>
            <HStack gap={2} wrap="wrap" justify="end">
              {g.resume && <Badge variant="success" label="Résumé" className="workspace-chip" />}
              {g.cover && <Badge variant="success" label="Cover letter" className="workspace-chip" />}
              {g.outdated && <Badge variant="warning" label="Outdated" className="workspace-chip" />}
            </HStack>
          </HStack>
          <RowActions>
            {kinds.map((kind) => {
              const labels = [`View ${DOCUMENT_LABEL[kind]}`, `Hide ${DOCUMENT_LABEL[kind]}`] as const;
              const label = labels[open === kind ? 1 : 0];
              return (
                <Button
                  key={kind}
                  variant="secondary"
                  label={label}
                  aria-expanded={open === kind}
                  aria-controls={open === kind ? panelId : undefined}
                  onClick={() => void toggle(kind)}
                >
                  <StableLabel shown={label} all={labels} />
                </Button>
              );
            })}
          </RowActions>
          {/* Outside the buttons and always mounted, so each change is announced once: the read starting, then a copy. */}
          <Announce>{open && loading ? `Opening the ${DOCUMENT_LABEL[open]}` : copy === "copied" ? "Copied to the clipboard." : ""}</Announce>
          {open && (
            <div id={panelId}>
              {loading ? (
                <MetaLine>Opening the {DOCUMENT_LABEL[open]}…</MetaLine>
              ) : error ? (
                <InlineAlert>{error}</InlineAlert>
              ) : text === null ? (
                <InlineAlert>This {DOCUMENT_LABEL[open]} could not be read. Generate it again from your shortlist.</InlineAlert>
              ) : (
                <VStack gap={3}>
                  <div
                    className="workspace-scroll-text workspace-plain-text"
                    role="region"
                    aria-label={`${g.job.title}: ${DOCUMENT_LABEL[open]} text`}
                    tabIndex={0}
                  >
                    <Text as="p">{text}</Text>
                  </div>
                  <RowActions>
                    <Button variant="secondary" label="Download PDF" onClick={() => void download()} />
                    <Button variant="secondary" label={copyLabel} onClick={() => void copyText()}>
                      <StableLabel shown={copyLabel} all={COPY_LABELS} />
                    </Button>
                  </RowActions>
                  {copy === "failed" && <InlineAlert>Copying didn&apos;t work here. Select the text instead.</InlineAlert>}
                </VStack>
              )}
            </div>
          )}
        </VStack>
      </Card>
    </div>
  );
}

type Confirming = { kind: "use" | "delete"; id: string } | { kind: "restore"; version: number } | null;

const openerKey = (c: NonNullable<Confirming>) => (c.kind === "restore" ? `restore:${c.version}` : `${c.kind}:${c.id}`);
const opener = (key: string) => `[data-workspace-opener="${key}"]`;

/** A confirmation under a row: the question, then the confirming action and Cancel. */
function Confirm({ children, text }: { children: React.ReactNode; text: string }) {
  return (
    <VStack gap={2} className="workspace-confirm">
      <Text as="p">{text}</Text>
      <RowActions>{children}</RowActions>
    </VStack>
  );
}

/**
 * The documents library (plan Task 1.11): the résumé source of truth with its earlier
 * versions (Restore), the user's uploads with their text-extraction state (Use as
 * résumé, Delete), and the generated résumés and cover letters per job (View, Download
 * PDF, Copy). Every write that replaces the résumé or deletes a file asks in the page first.
 */
export function DocumentsPage({
  resume,
  versions,
  documents,
  generated,
}: {
  resume: { text: string | null; updatedAt: string | null };
  versions: ResumeVersion[];
  documents: DocumentMeta[];
  generated: GeneratedDocuments[];
}) {
  const router = useRouter();
  const actions = useWorkspaceActions();
  const deleteDocument = actions.deleteDocument ?? deleteDocumentAction;
  const replaceResume = actions.replaceResume ?? replaceResumeWithDocument;
  const restoreResumeVersion = actions.restoreResumeVersion ?? restoreResumeVersionAction;
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<Confirming>(null);
  // A success shows at the top of the page; a failure beside the control that failed (`from`: the opener's key, or "upload").
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string; from: string } | null>(null);
  const failure = message?.tone === "danger" ? message : null;
  const [file, setFile] = useState<File | null>(null);
  const [uploadKey, setUploadKey] = useState(0);
  const inFlight = useRef(false);
  // A confirmation opens in place of the button that asked and closes back to it; a deleted file's
  // row is gone, so focus goes to the next one. Focus never falls to <body>.
  const screenState = useMemo(() => ({ confirming, versions, documents }), [confirming, versions, documents]);
  const remember = useRestoreFocus(screenState);

  const ask = (next: NonNullable<Confirming>) => {
    remember(null, "[data-workspace-cancel]");
    setConfirming(next);
  };
  const dismiss = (from: NonNullable<Confirming>) => {
    remember(null, opener(openerKey(from)));
    setConfirming(null);
  };
  const run = (from: NonNullable<Confirming>, work: () => Promise<DocumentActionResult>, done: string) => {
    // One change at a time: a second press while one is in flight does nothing.
    if (inFlight.current) return;
    inFlight.current = true;
    remember(null, opener(openerKey(from)), '[data-workspace-section="uploads"] [data-workspace-row]', "[data-workspace-upload] button");
    // Cleared where the press happens, not inside the transition (which commits its updates together with its end):
    // the old alert goes at once and a failure inserts a new one, which is announced again.
    setMessage(null);
    startTransition(async () => {
      try {
        const out = await work();
        setConfirming(null);
        if (!out.ok) {
          setMessage({ tone: "danger", text: out.message, from: openerKey(from) });
          return;
        }
        // Document server actions already revalidatePath("/documents"); only upload()
        // (which calls the API route directly) needs an explicit router.refresh().
        setMessage({ tone: "success", text: done, from: openerKey(from) });
      } catch {
        setConfirming(null);
        setMessage({ tone: "danger", text: "That change could not be saved. Try again.", from: openerKey(from) });
      } finally {
        inFlight.current = false;
      }
    });
  };

  const upload = () => {
    if (!file || inFlight.current) return;
    inFlight.current = true;
    // Cleared where the press happens, not inside the transition (which commits its updates together with its end):
    // the old alert goes at once and a failure inserts a new one, which is announced again.
    setMessage(null);
    startTransition(async () => {
      try {
        const body = new FormData();
        body.append("file", file);
        const res = await fetch("/api/agent/upload", { method: "POST", body });
        if (!res.ok) {
          const code = await res.json().then((j: { error?: unknown }) => j.error, () => null);
          setMessage({ tone: "danger", text: uploadErrorMessage(code), from: "upload" });
          return;
        }
        setFile(null);
        setUploadKey((k) => k + 1);
        setMessage({ tone: "success", text: `Uploaded ${file.name}.`, from: "upload" });
        router.refresh();
      } catch {
        setMessage({ tone: "danger", text: UPLOAD_FAILED, from: "upload" });
      } finally {
        inFlight.current = false;
      }
    });
  };

  return (
    <VStack gap={6} data-workspace-board>
      {message?.tone === "success" && <Alert tone="success">{message.text}</Alert>}

      <VStack as="section" gap={3} aria-labelledby="ws-docs-resume">
        <SectionTitle id="ws-docs-resume">Your résumé</SectionTitle>
        <Card padding={4}>
          {resume.text ? (
            <VStack gap={3}>
              <MetaLine>
                The source of truth for reviews and generated documents.
                {resume.updatedAt ? ` Profile last saved ${day(resume.updatedAt)}.` : ""}
              </MetaLine>
              <DetailDisclosure title="Show résumé text">
                <div className="workspace-scroll-text workspace-plain-text" role="region" aria-label="Résumé text" tabIndex={0}>
                  <Text as="p">{resume.text}</Text>
                </div>
              </DetailDisclosure>
            </VStack>
          ) : (
            <EmptyLine>No résumé yet. Upload one below, or add it on your profile.</EmptyLine>
          )}
        </Card>
        {versions.length > 0 && (
          <VStack as="ol" gap={3} aria-label="Earlier résumés" className="workspace-list-plain">
            {versions.map((v) => {
              const asking = confirming?.kind === "restore" && confirming.version === v.version;
              return (
                <VStack as="li" key={v.version} gap={2} className="workspace-versions__item">
                  <HStack align="center" wrap="wrap" gap={3}>
                    <Text weight="semibold">Version {v.version}</Text>
                    <Text type="supporting">
                      {VERSION_SOURCE[v.source]} · <time dateTime={v.createdAt}>{day(v.createdAt)}</time>
                    </Text>
                    {!asking && (
                      <ArmedButton
                        variant="secondary"
                        label="Restore"
                        isDisabled={pending}
                        data-workspace-opener={`restore:${v.version}`}
                        onClick={() => ask({ kind: "restore", version: v.version })}
                      />
                    )}
                  </HStack>
                  {failure?.from === `restore:${v.version}` && <InlineAlert>{failure.text}</InlineAlert>}
                  {asking && (
                    <Confirm text="Make this version your résumé again? Your current résumé is kept as an earlier version.">
                      <ArmedButton
                        variant="primary"
                        label="Restore this version"
                        isDisabled={pending}
                        onClick={() => run({ kind: "restore", version: v.version }, () => restoreResumeVersion(v.version), `Version ${v.version} is your résumé again.`)}
                      />
                      <Button variant="ghost" label="Cancel" isDisabled={pending} data-workspace-cancel onClick={() => dismiss({ kind: "restore", version: v.version })} />
                    </Confirm>
                  )}
                  <DetailDisclosure title="Show text">
                    <div className="workspace-scroll-text workspace-plain-text" role="region" aria-label={`Version ${v.version} text`} tabIndex={0}>
                      <Text as="p">{v.text}</Text>
                    </div>
                  </DetailDisclosure>
                </VStack>
              );
            })}
          </VStack>
        )}
      </VStack>

      <VStack as="section" gap={3} aria-labelledby="ws-docs-uploads" data-workspace-section="uploads">
        <SectionTitle id="ws-docs-uploads" count={documents.length}>Uploads</SectionTitle>
        {/* The file comes from a native input, visually hidden but focusable, with its label drawn as the theme's
            pill (the same pattern as the résumé upload): Tab reaches it, the focus ring shows on the pill, and
            Enter or Space opens the chooser. */}
        <VStack gap={2} data-workspace-upload>
          <HStack gap={3} align="center" wrap="wrap">
            <input
              key={uploadKey}
              id="ws-docs-file"
              className="resume-upload__input"
              data-ui-contract-composite="documents file input (visually hidden; the Add a file label is its pill)"
              type="file"
              accept={UPLOAD_ACCEPT}
              disabled={pending}
              aria-describedby="ws-docs-file-help"
              onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
            />
            <label htmlFor="ws-docs-file" className="resume-upload__pill"><Icon icon={Upload} size="sm" />Add a file</label>
            <Text type="supporting" className="workspace-plain-text">{file ? file.name : "No file chosen"}</Text>
            <Button variant="secondary" label="Upload" isDisabled={pending || file === null} isLoading={pending && file !== null} onClick={upload} />
            <Announce>{pending && file !== null ? "Uploading" : ""}</Announce>
          </HStack>
          {failure?.from === "upload" && <InlineAlert>{failure.text}</InlineAlert>}
          <Text id="ws-docs-file-help" type="supporting">PDF, PNG, JPEG, WebP, plain text or Markdown, up to 4 MB. Text in images is read by the agent and counts toward its budget.</Text>
        </VStack>
        {documents.length === 0 ? (
          <EmptyLine>No uploads yet.</EmptyLine>
        ) : (
          <VStack gap={3}>
            {documents.map((d) => {
              const state = EXTRACTION[d.extraction];
              const titleId = `ws-doc-${d.id}`;
              const confirmUse = confirming?.kind === "use" && confirming.id === d.id;
              const confirmDelete = confirming?.kind === "delete" && confirming.id === d.id;
              return (
                <RowCard key={d.id} titleId={titleId} rowId={d.id} failure={failure?.from === `use:${d.id}` || failure?.from === `delete:${d.id}` ? failure.text : null}>
                  <HStack gap={3} align="start">
                    <StackItem size="fill">
                      <VStack gap={1} className="workspace-plain-text">
                        <Text as="p" id={titleId} weight="semibold">
                          {d.filename}
                        </Text>
                        <MetaLine>
                          {sizeLabel(d.bytes)} · Uploaded <time dateTime={d.createdAt}>{day(d.createdAt)}</time>
                        </MetaLine>
                      </VStack>
                    </StackItem>
                    <HStack gap={2} wrap="wrap" justify="end">
                      <Badge variant={state.variant} label={state.label} className="workspace-chip" />
                    </HStack>
                  </HStack>
                  {state.note && <Text type="supporting" className="workspace-plain-text">{state.note}</Text>}
                  {confirmUse && (
                    <Confirm text={`Replace your résumé with the text from ${d.filename}? Your current résumé is kept as an earlier version.`}>
                      <ArmedButton variant="primary" label="Replace résumé" isDisabled={pending} onClick={() => run({ kind: "use", id: d.id }, () => replaceResume(d.id), `${d.filename} is now your résumé.`)} />
                      <Button variant="ghost" label="Cancel" isDisabled={pending} data-workspace-cancel onClick={() => dismiss({ kind: "use", id: d.id })} />
                    </Confirm>
                  )}
                  {confirmDelete && (
                    <Confirm text={`Delete ${d.filename}? This cannot be undone.`}>
                      <ArmedButton variant="destructive" label="Delete permanently" isDisabled={pending} onClick={() => run({ kind: "delete", id: d.id }, () => deleteDocument(d.id), `Deleted ${d.filename}.`)} />
                      <Button variant="ghost" label="Cancel" isDisabled={pending} data-workspace-cancel onClick={() => dismiss({ kind: "delete", id: d.id })} />
                    </Confirm>
                  )}
                  {!confirmUse && !confirmDelete && (
                    <RowActions>
                      {d.extraction === "ok" && (
                        <ArmedButton variant="secondary" label="Use as résumé" isDisabled={pending} data-workspace-opener={`use:${d.id}`} onClick={() => ask({ kind: "use", id: d.id })} />
                      )}
                      <ArmedButton variant="ghost" label="Delete" isDisabled={pending} data-workspace-opener={`delete:${d.id}`} onClick={() => ask({ kind: "delete", id: d.id })} />
                    </RowActions>
                  )}
                </RowCard>
              );
            })}
          </VStack>
        )}
      </VStack>

      <VStack as="section" gap={3} aria-labelledby="ws-docs-generated">
        <SectionTitle id="ws-docs-generated" count={generated.length}>Generated for jobs</SectionTitle>
        {generated.length === 0 ? (
          <EmptyLine>No tailored résumés or cover letters yet. Generate one from a job on your shortlist, or ask the agent.</EmptyLine>
        ) : (
          // Not a ul: the theme reads a link inside an li as running text (20px). A role keeps the list.
          <VStack role="list" gap={3} aria-label="Generated documents">
            {generated.map((g) => (
              <GeneratedRow key={`${g.job.jobId}:${g.preparedAt}`} g={g} />
            ))}
          </VStack>
        )}
      </VStack>
    </VStack>
  );
}
