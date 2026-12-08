"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, CircleCheck, Download, RefreshCw, Sparkles } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { JobRow } from "@/lib/types";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import type { TailoredCoverLetter } from "@/lib/rolefit/coverLetterSchema";
import { composeCoverLetterText } from "@/lib/rolefit/coverLetterText";
import type { GreenhouseQuestions } from "@/lib/rolefit/greenhouseQuestions";
import type { PrefilledAnswer } from "@/lib/rolefit/prefillSchema";
import { mergeGreenhouseQuestions } from "@/lib/rolefit/greenhouseAnswers";
import { hasCoverLetterQuestion } from "@/lib/rolefit/coverLetterQuestion";
import { applyUrl } from "@/lib/rolefit/applyUrl";
import { atsLabel as atsLabelOf } from "@/lib/rolefit/ats";
import { ResumePanel, legacyCopy, PanelCopy, CopyTextButton } from "./ResumePanel";
import { CoverLetterEditor } from "./CoverLetterEditor";
import { GenerationInstructions } from "./GenerationInstructions";
import { downloadPdf } from "@/lib/rolefit/downloadPdf";
import type { PrepareLegStatus } from "./RolefitBoard";
import { Announce, StableLabel, useFocusReplacement, useRefocusWhenSettled } from "./detailControls";

const PREFILLING = "Prefilling… ~60s";

function copyToClipboard(text: string) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
    } else {
      legacyCopy(text);
    }
  } catch {
    legacyCopy(text);
  }
}

export interface ApplicationPanelProps {
  job: JobRow;
  isAuthed: boolean;
  /** Retained content stays readable when review prerequisites do not permit generation. */
  allowGeneration?: boolean;
  // Résumé (state owned by the board, keyed by job id)
  resumeState: string | undefined;
  resumeData: TailoredResume | undefined;
  resumeError?: string;
  resumeStale: boolean;
  onGenerateResume: () => void;
  onRegenerateResume: () => void;
  onCopyResume: () => void;
  resumeCopyLabel: string;
  usingSample: boolean;
  onOpenProfile: () => void;
  // Per-job generation instructions (ride the next generate/regenerate/prepare request).
  resumeInstructions: string;
  onResumeInstructionsChange: (v: string) => void;
  coverInstructions: string;
  onCoverInstructionsChange: (v: string) => void;
  // Save the instruction draft (persists independently of generating) + applied-status.
  resumeInstructionsDirty: boolean;
  resumeInstructionsApplied: "none" | "applied" | "pending";
  onSaveResumeInstructions: () => Promise<void>;
  coverInstructionsDirty: boolean;
  coverInstructionsApplied: "none" | "applied" | "pending";
  onSaveCoverInstructions: () => Promise<void>;
  // Cover letter (state owned by the board, keyed by job id)
  coverState: string | undefined;
  coverData: TailoredCoverLetter | undefined;
  coverError?: string;
  onGenerateCover: () => void;
  onRegenerateCover: () => void;
  // Human edit overlay (Phase: editable cover letters). Non-null = a CURRENT
  // (non-superseded) edit that displays/downloads over the structured original.
  coverEditedText: string | null;
  onCoverEditSaved: (jobId: string, text: string) => void;
  onCoverEditReset: (jobId: string) => void;
  // One-click: build + persist the application package
  onPrepare: () => void;
  // Single generation lock for this job (résumé/cover/prepare) + cancel + last per-leg result.
  generating?: boolean;
  onCancelGeneration?: () => void;
  prepareStatus?: PrepareLegStatus | null;
  // Persisted package extras (Phase 3). Greenhouse postings carry the real question
  // schema + LLM-prefilled answers; everything else falls back to the generic package.
  greenhouseQuestions: GreenhouseQuestions | null;
  prefilledAnswers: PrefilledAnswer[] | null;
  status: "prepared" | "applied" | null;
  appliedAt: string | null;
}

export function ApplicationPanel({
  job,
  isAuthed,
  allowGeneration = true,
  resumeState,
  resumeData,
  resumeError,
  resumeStale,
  onGenerateResume,
  onRegenerateResume,
  onCopyResume,
  resumeCopyLabel,
  usingSample,
  onOpenProfile,
  resumeInstructions,
  onResumeInstructionsChange,
  coverInstructions,
  onCoverInstructionsChange,
  resumeInstructionsDirty,
  resumeInstructionsApplied,
  onSaveResumeInstructions,
  coverInstructionsDirty,
  coverInstructionsApplied,
  onSaveCoverInstructions,
  coverState,
  coverData,
  coverError,
  onGenerateCover,
  onRegenerateCover,
  coverEditedText,
  onCoverEditSaved,
  onCoverEditReset,
  onPrepare,
  generating,
  onCancelGeneration,
  prepareStatus,
  greenhouseQuestions,
  prefilledAnswers,
  status,
  appliedAt,
}: ApplicationPanelProps) {
  // Ephemeral "Copied!" feedback for the cover letter + per-field answers.
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  // Application-questions panel is collapsed by default — Apply stays the top CTA, the
  // questions are a reference the operator opens on demand.
  const [questionsOpen, setQuestionsOpen] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copyTimerRef.current) clearTimeout(copyTimerRef.current); }, []);

  const flashCopied = (key: string, text: string) => {
    copyToClipboard(text);
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(
      () => setCopiedKey((prev) => (prev === key ? null : prev)),
      1600,
    );
  };

  const applyHref = applyUrl(job.ats, job.url);
  const atsLabel = atsLabelOf(job.ats);

  const coverBusy = coverState === "busy";
  const coverDone = coverState === "done";
  const coverError_ = coverState === "error";
  const coverIdle = !coverState || coverState === "idle";
  const preparing = resumeState === "busy" || coverState === "busy";

  // Phase 3: persisted package status + Greenhouse Q/A.
  const prepared = status === "prepared" || status === "applied";
  // The cover letter's Cancel unmounts itself: focus goes to the control the panel shows next.
  const { arm: armCoverFocus, takeFocus: takeCoverFocus } = useFocusReplacement();
  const coverPanelRef = useRef<HTMLDivElement>(null);
  useRefocusWhenSettled(coverPanelRef, coverBusy);
  const prefillLabel = preparing ? PREFILLING : prepared ? "Re-prefill" : "Prefill application";
  const applied = status === "applied";
  // Every text-answerable question this posting asks, paired with its prefilled answer
  // when one exists — so answered AND still-unanswered (required) questions both render.
  const ghRows = mergeGreenhouseQuestions(greenhouseQuestions, prefilledAnswers);
  const hasGreenhouse = ghRows.length > 0;
  // Does this posting ask for a cover letter? Same detection the prepare route uses
  // (the `cover_letter` field name, not just the label) — so a cover-letter-only,
  // file-field posting (no text-answerable rows) still flags in the summary.
  const coverRequested = hasCoverLetterQuestion(greenhouseQuestions);
  const appliedDate = appliedAt ? new Date(appliedAt).toLocaleDateString() : null;

  // Cover-letter PDF download — shared helper handles the import + .txt fallback.
  const handleCoverDownload = async () => {
    if (!coverData && !coverEditedText) return;
    const fname = `Cover Letter - ${job.company_name} - ${job.title}.pdf`.replace(/[\\/:*?"<>|]/g, " ");
    const text = coverEditedText ?? composeCoverLetterText(coverData!);
    await downloadPdf(
      fname,
      (doc) => {
        const W: number = doc.internal.pageSize.getWidth();
        const M = 56;
        let y = 72;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(11);
        doc.setTextColor(31, 36, 48);
        const wrap = (txt: string): string[] => doc.splitTextToSize(txt, W - 2 * M);
        const writeBlock = (txt: string) => {
          wrap(txt).forEach((l: string) => {
            if (y > 720) { doc.addPage(); y = 72; }
            doc.text(l, M, y);
            y += 16;
          });
        };
        if (coverEditedText) {
          // Edited letters are plain text: render line-by-line, blank lines as spacing.
          coverEditedText.split("\n").forEach((line) => {
            if (line.trim() === "") { y += 10; return; }
            writeBlock(line);
          });
        } else {
          writeBlock(coverData!.greeting);
          y += 8;
          coverData!.paragraphs.forEach((p) => { writeBlock(p); y += 10; });
          writeBlock(coverData!.closing);
          writeBlock(coverData!.signature);
        }
      },
      text,
    );
  };

  // Per-leg failures from the last prepare. Résumé + cover retry their own endpoints;
  // there's no answers-only route, so "answers" retries the whole prepare.
  const failedLegs: { key: string; label: string; onRetry: () => void }[] = [];
  if (allowGeneration && prepareStatus) {
    if (prepareStatus.resume === "failed") failedLegs.push({ key: "resume", label: "résumé", onRetry: onGenerateResume });
    if (prepareStatus.coverLetter === "failed") failedLegs.push({ key: "coverLetter", label: "cover letter", onRetry: onGenerateCover });
    if (prepareStatus.answers === "failed") failedLegs.push({ key: "answers", label: "application answers", onRetry: onPrepare });
  }

  const coverInstructionsBox = allowGeneration && (
    <GenerationInstructions
      value={coverInstructions}
      onChange={onCoverInstructionsChange}
      kind="cover letter"
      onSave={onSaveCoverInstructions}
      dirty={coverInstructionsDirty}
      appliedState={coverInstructionsApplied}
    />
  );

  return (
    <VStack gap={4}>
      {/* ── Header: title + prepare + apply. "Apply on {ATS}" is the detail pane's one main-fill
          action at all times; Prefill leads only when the job has no usable apply url. ── */}
      <Card variant="muted" padding={4} className="generation-panel">
        <HStack gap={4} vAlign="center" wrap="wrap" className="generation-header">
          <div className="generation-row__copy generation-row__copy--wide">
            <PanelCopy title="Application">
              {job.ats === "greenhouse"
                ? "Tailored résumé, prefilled answers, and — when this posting asks — a cover letter."
                : `Tailored résumé and cover letter — ready for ${job.company_name}.`}
            </PanelCopy>
          </div>
          {status === "prepared" && <Badge label="Prepared application" />}
          {applied && (
            <Badge variant="success" icon={<Icon icon={Check} size="sm" />} label={`Applied${appliedDate ? ` · ${appliedDate}` : ""}`} />
          )}
          {allowGeneration && isAuthed && job.ats === "greenhouse" && (
            <Button
              variant={applyHref || prepared ? "secondary" : "primary"}
              label={prefillLabel}
              icon={<Icon icon={Sparkles} />}
              onClick={onPrepare}
              isDisabled={preparing || generating}
            >
              <StableLabel shown={prefillLabel} all={[PREFILLING, prepared ? "Re-prefill" : "Prefill application"]} />
            </Button>
          )}
          {allowGeneration && isAuthed && job.ats === "greenhouse" && <Announce>{preparing ? PREFILLING : ""}</Announce>}
          {applyHref && (
            <Button
              // The detail pane's one main fill, for a signed-in user. Signed out, "Sign up" in the
              // header is the board's main action, so this is an outline action.
              variant={isAuthed ? "primary" : "secondary"}
              href={applyHref}
              target="_blank"
              rel="noopener noreferrer"
              label={`Apply on ${atsLabel}`}
              endContent={<Icon icon={ArrowRight} />}
            />
          )}
        </HStack>
      </Card>

      {/* Per-leg prepare failures — retry only the parts that failed (résumé / cover hit
          their own endpoints; answers re-runs Prepare, as there's no answers-only route). */}
      {failedLegs.length > 0 && (
        <Banner status="error" title="Some parts couldn't be prefilled" collapsible={false}>
          <HStack gap={2} wrap="wrap">
            {failedLegs.map((leg) => (
              <Button key={leg.key} variant="secondary" size="sm" label={`Retry ${leg.label}`} onClick={leg.onRetry} isDisabled={generating} />
            ))}
          </HStack>
        </Banner>
      )}

      {/* ── Tailored résumé (reused ResumePanel) ── */}
      <ResumePanel
        job={job}
        isAuthed={isAuthed}
        allowGeneration={allowGeneration}
        state={resumeState}
        data={resumeData}
        error={resumeError}
        stale={resumeStale}
        onGenerate={onGenerateResume}
        onRegenerate={onRegenerateResume}
        onCopy={onCopyResume}
        copyLabel={resumeCopyLabel}
        usingSample={usingSample}
        onOpenProfile={onOpenProfile}
        instructions={resumeInstructions}
        onInstructionsChange={onResumeInstructionsChange}
        onSaveInstructions={onSaveResumeInstructions}
        instructionsDirty={resumeInstructionsDirty}
        instructionsApplied={resumeInstructionsApplied}
        generating={generating}
        onCancelGeneration={onCancelGeneration}
      />

      {/* ── Cover letter ── */}
      <Card ref={coverPanelRef} padding={0} className="generation-panel">
        {/* Idle (authed) */}
        {allowGeneration && isAuthed && coverIdle && (
          <HStack gap={4} vAlign="center" className="generation-row" data-tone="muted">
            <div className="generation-row__copy">
              <PanelCopy title="Cover letter">A focused letter that ties your background to this role.</PanelCopy>
              {coverInstructionsBox}
            </div>
            <Button ref={takeCoverFocus} variant="secondary" label="Generate cover letter" icon={<Icon icon={Sparkles} />} onClick={() => { armCoverFocus(); onGenerateCover(); }} isDisabled={generating} />
          </HStack>
        )}

        {/* Anon: sign-in nudge */}
        {allowGeneration && !isAuthed && coverIdle && (
          <HStack gap={4} vAlign="center" className="generation-row" data-tone="muted">
            <div className="generation-row__copy">
              <PanelCopy title="Cover letter">Sign in to draft a cover letter tailored to this exact role.</PanelCopy>
            </div>
            <Button variant="secondary" href="/login" label="Sign in" />
          </HStack>
        )}

        {/* Busy */}
        {coverBusy && (
          <HStack ref={takeCoverFocus} tabIndex={-1} gap={4} vAlign="center" className="generation-row" data-tone="muted">
            <Spinner size="xl" aria-label="Generating" />
            <div className="generation-row__copy">
              <PanelCopy title={`Drafting your cover letter for ${job.company_name}…`}>
                Connecting your experience to this role&apos;s requirements. Usually about 30 seconds.
              </PanelCopy>
            </div>
            {onCancelGeneration && <Button ref={takeCoverFocus} variant="secondary" size="sm" label="Cancel" onClick={() => { armCoverFocus(); onCancelGeneration(); }} />}
          </HStack>
        )}

        {/* Done */}
        {coverDone && coverData && (
          <VStack gap={0} className="generation-row generation-done" data-tone="success">
            <HStack gap={2} vAlign="center">
              <Icon icon={CircleCheck} color="success" />
              <Text weight="bold" className="generation-row__copy">Cover letter ready — tailored to {job.company_name}</Text>
              {coverEditedText && (
                <span className="generation-row__end"><Badge variant="highlight" label="Edited" /></span>
              )}
            </HStack>
            {coverEditedText ? (
              <Text as="div" type="supporting" className="generation-artifact generation-artifact--scroll job-detail__prose">
                {coverEditedText}
              </Text>
            ) : (
              <VStack gap={3} className="generation-artifact generation-artifact--scroll">
                <Text type="supporting" weight="semibold">{coverData.greeting}</Text>
                {coverData.paragraphs.map((p, i) => (
                  <Text as="p" key={i} type="supporting">{p}</Text>
                ))}
                <VStack gap={0.5}>
                  <Text type="supporting">{coverData.closing}</Text>
                  <Text type="supporting" weight="bold">{coverData.signature}</Text>
                </VStack>
              </VStack>
            )}
            <HStack gap={2} vAlign="center" wrap="wrap" className="generation-actions">
              <Button variant="secondary" label="Download PDF" icon={<Icon icon={Download} />} onClick={handleCoverDownload} />
              <CopyTextButton
                label={copiedKey === "cover" ? "Copied!" : "Copy text"}
                onClick={() => flashCopied("cover", coverEditedText ?? composeCoverLetterText(coverData))}
              />
              {allowGeneration && (
                <Button ref={takeCoverFocus} variant="secondary" label="Regenerate" icon={<Icon icon={RefreshCw} />} onClick={() => { armCoverFocus(); onRegenerateCover(); }} isDisabled={generating} />
              )}
            </HStack>
            {coverInstructionsBox}
            <CoverLetterEditor
              job={job}
              letterText={coverEditedText ?? composeCoverLetterText(coverData)}
              hasEdit={Boolean(coverEditedText)}
              isAuthed={isAuthed}
              onSaved={onCoverEditSaved}
              onReset={onCoverEditReset}
            />
          </VStack>
        )}

        {/* Error */}
        {allowGeneration && coverError_ && (
          <HStack gap={4} vAlign="center" className="generation-row" data-tone="error">
            <div className="generation-row__copy">
              <VStack gap={0.5}>
                <Text weight="bold" color="inherit" className="job-detail__tone" data-tone="error">Cover letter failed</Text>
                {coverError && <Text type="supporting" color="secondary" weight="medium">{coverError}</Text>}
              </VStack>
            </div>
            <Button ref={takeCoverFocus} variant="secondary" label="Retry" onClick={() => { armCoverFocus(); onGenerateCover(); }} isDisabled={generating} />
          </HStack>
        )}
      </Card>

      {/* ── Greenhouse application questions (this posting's real form) ── */}
      {isAuthed && (hasGreenhouse || coverRequested) && (
        <Card padding={4} className="generation-panel">
          {/* Collapsed by default: a disclosure whose whole header row (the question count and the
              "cover letter requested" flag) is its trigger. Apply stays the top CTA; the operator
              opens the questions on demand. Closed, the questions are not rendered. */}
          <Collapsible
            isOpen={questionsOpen}
            onOpenChange={setQuestionsOpen}
            chevronPosition="start"
            trigger={
              <HStack as="span" gap={2} vAlign="center" wrap="wrap" className="generation-questions__trigger">
                <Text weight="bold">Application questions</Text>
                <Badge label="Greenhouse" />
                <Text type="supporting" color="secondary" weight="semibold" className="generation-row__end">
                  {[
                    ghRows.length > 0 ? `${ghRows.length} question${ghRows.length === 1 ? "" : "s"}` : null,
                    coverRequested ? "cover letter requested" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  {ghRows.length > 0 ? ` · ${questionsOpen ? "Hide" : "Show"}` : ""}
                </Text>
              </HStack>
            }
          >
            {/* Only the text-answerable questions expand; a cover-letter-only posting has an
                empty ghRows, so the panel is just the summary flag. */}
            {questionsOpen && ghRows.length > 0 && (
              <VStack gap={3}>
                <Text as="p" type="supporting" color="secondary" weight="medium">
                  Pre-filled from your profile and résumé where possible — review before submitting,
                  and fill in anything still marked “Needs your answer” on the form.
                </Text>
                {/* Every question this posting asks: answered ones carry a suggested answer +
                    copy button; unanswered (often required) ones stay visible so the operator
                    never discovers a missing required field only on the live form. */}
                {ghRows.map((row) => (
                  <VStack key={row.key} gap={2} className="generation-question">
                    <HStack gap={2} vAlign="start">
                      <Text type="supporting" weight="bold" className="generation-row__copy">{row.label}</Text>
                      {row.required && <Badge variant="warning" label="Required" />}
                      {row.answer != null && (
                        <CopyTextButton
                          size="sm"
                          idle="Copy"
                          label={copiedKey === row.key ? "Copied!" : "Copy"}
                          onClick={() => flashCopied(row.key, row.answer as string)}
                        />
                      )}
                    </HStack>
                    {row.answer != null ? (
                      <Text as="p" type="supporting" className="job-detail__prose">{row.answer}</Text>
                    ) : (
                      <Text as="p" type="supporting" weight="semibold" color="inherit" className="job-detail__tone" data-tone="warning">
                        Needs your answer — fill this in on the form.
                      </Text>
                    )}
                  </VStack>
                ))}
              </VStack>
            )}
          </Collapsible>
        </Card>
      )}
    </VStack>
  );
}
