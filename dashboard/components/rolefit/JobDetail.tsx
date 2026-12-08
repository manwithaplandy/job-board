"use client";

import { useState } from "react";
import { ArrowRight, Check, ChevronDown, ChevronUp, TriangleAlert } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { lifecycleLabels } from "@/lib/jobLifecycleState";
import type { ApplicationPackage, JobReviewDetail, JobRow } from "@/lib/types";
import type { TailoredResume } from "@/lib/rolefit/resumeSchema";
import type { TailoredCoverLetter } from "@/lib/rolefit/coverLetterSchema";
import type { CorrectionForm } from "@/lib/rolefit/correction";
import type { GreenhouseQuestions } from "@/lib/rolefit/greenhouseQuestions";
import type { PrepareLegStatus } from "./RolefitBoard";
import { fitColor, initialsOf, fmtPay, fmtPosted } from "@/lib/rolefit/fit";
import { displayEnumLabel } from "@/lib/rolefit/taxonomy";
import { applyUrl as normalizeApplyUrl } from "@/lib/rolefit/applyUrl";
import { ApplicationPanel } from "./ApplicationPanel";
import { ReviewPanel } from "./ReviewPanel";
import { ErrorState, LoadingState } from "@/components/ui/SystemStates";
import { ArmedButton, DetailDisclosure } from "./detailControls";

// Generic "Apply" link → the job's ATS posting. Opens a new tab; rel guards the
// opener. Now only the fallback for not-yet-reviewed roles (which have no
// Application panel); reviewed roles apply via "Apply on {provider}" in the panel.
function ApplyButton({ url, isAuthed }: { url: string; isAuthed: boolean }) {
  return (
    <Button
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      // Signed out, the header's "Sign up" is the board's one main fill.
      variant={isAuthed ? "primary" : "secondary"}
      label="Apply"
      endContent={<Icon icon={ArrowRight} />}
    />
  );
}

// Palette from the reference design's getBaseJobs() logoBg array (theme-local tokens), as JobCard.
const LOGO_COLORS = Array.from({ length: 16 }, (_, i) => `var(--logo-${i + 1})`);

function logoColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = ((h * 31) + name.charCodeAt(i)) >>> 0;
  return LOGO_COLORS[h % LOGO_COLORS.length];
}

/** A section title inside the pane (not a heading, as before). */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return <Text weight="bold" type="supporting">{children}</Text>;
}

export interface JobDetailProps {
  job: JobRow;
  currentDescription?: string | null;
  currentQuestions?: GreenhouseQuestions | null;
  descriptionIsSaved?: boolean;
  nowIso: string;
  isAuthed: boolean;
  gen: Record<string, string>;
  genData: Record<string, TailoredResume>;
  genError: Record<string, string>;
  onGenerate: (job: JobRow) => void;
  onCopy: (job: JobRow, data: TailoredResume) => void;
  copiedId: string | null;
  // Cover letter (state keyed by job id, owned by the board)
  coverGen: Record<string, string>;
  coverData: Record<string, TailoredCoverLetter>;
  coverError: Record<string, string>;
  onGenerateCover: (job: JobRow) => void;
  // Per-job generation instructions (maps keyed by job id, owned by the board) — the value
  // rides the next generate/regenerate/prepare request.
  resumeInstructions: Record<string, string>;
  coverInstructions: Record<string, string>;
  onResumeInstructionsChange: (jobId: string, v: string) => void;
  onCoverInstructionsChange: (jobId: string, v: string) => void;
  // The persisted saved-draft values the boxes would reload to (drive Save "dirty"), plus
  // the per-leg Save handlers. Keyed by job id, owned by the board.
  savedResumeInstructions: Record<string, string>;
  savedCoverInstructions: Record<string, string>;
  onSaveResumeInstructions: (jobId: string) => Promise<void>;
  onSaveCoverInstructions: (jobId: string) => Promise<void>;
  // Human cover-letter edits (current/non-superseded only), keyed by job id, owned by the board.
  coverEdited: Record<string, string>;
  onCoverEditSaved: (jobId: string, text: string) => void;
  onCoverEditReset: (jobId: string) => void;
  onPrepare: (job: JobRow) => void;
  // Single generation lock for this job (résumé/cover/prepare share one slot) + cancel.
  generating?: boolean;
  onCancelGeneration?: () => void;
  // Per-leg result of the last prepare — failed legs get an inline retry.
  prepareStatus?: PrepareLegStatus | null;
  // Job-level Greenhouse question schema (shared job_questions table). Static server
  // data forwarded to the application panel; per-user prefilled answers ride the package.
  greenhouseQuestions: GreenhouseQuestions | null;
  // Persisted package for the selected job (Phase 3) — undefined until prepared.
  pkg?: ApplicationPackage;
  // True when the shown tailored résumé was generated from an older profile_version.
  resumeStale: boolean;
  onMarkApplied: (job: JobRow) => void;
  onOpenProfile: () => void;
  onReject?: (job: JobRow) => void;
  onUnapply?: (job: JobRow) => void;
  // Session-rejected (hidden from the default board); the Rejected view surfaces an un-reject.
  isRejected?: boolean;
  onUnreject?: (job: JobRow) => void;
  onCorrected?: (jobId: string, form: CorrectionForm) => void;
  // Signalled true while the inline correction editor is open (mirrors ReviewPanel's local
  // `editing`); the board suppresses global keyboard nav so it can't remount this pane and
  // discard the unsaved correction.
  onCorrectionEditingChange?: (editing: boolean) => void;
  detailState?: { status: "loading" } | { status: "error" } | { status: "done"; detail: JobReviewDetail } | undefined;
  onRetryDetail?: () => void;
}

export function JobDetail({
  job,
  currentDescription,
  currentQuestions,
  descriptionIsSaved,
  nowIso,
  isAuthed,
  gen,
  genData,
  genError,
  onGenerate,
  onCopy,
  copiedId,
  coverGen,
  coverData,
  coverError,
  onGenerateCover,
  resumeInstructions,
  coverInstructions,
  onResumeInstructionsChange,
  onCoverInstructionsChange,
  savedResumeInstructions,
  savedCoverInstructions,
  onSaveResumeInstructions,
  onSaveCoverInstructions,
  coverEdited,
  onCoverEditSaved,
  onCoverEditReset,
  onPrepare,
  generating,
  onCancelGeneration,
  prepareStatus,
  greenhouseQuestions,
  pkg,
  resumeStale,
  onMarkApplied,
  onOpenProfile,
  onReject,
  onUnapply,
  isRejected,
  onUnreject,
  onCorrected,
  onCorrectionEditingChange,
  detailState,
  onRetryDetail,
}: JobDetailProps) {
  const hasReview = job.fit_score != null;
  const hasApplication = hasReview || pkg != null;
  const applied = pkg?.status === "applied";
  const fit = job.fit_score ?? 0;
  const c = fitColor(fit);
  const CIRC = 2 * Math.PI * 34;
  const ringOffset = CIRC * (1 - fit / 100);

  const logoBg = logoColor(job.company_name);
  const initials = initialsOf(job.company_name);
  const payLabel = fmtPay(job);
  const rawArrangement = job.work_arrangement;
  // displayEnumLabel hides the literal "unknown" taxonomy value and Title-Cases the rest,
  // matching JobCard (and the seniority pill below) so the treatments can't drift.
  const arrangement = displayEnumLabel(rawArrangement);
  const seniorityLabel = displayEnumLabel(job.seniority);
  const metaLine = [job.company_name, job.location, arrangement]
    .filter(Boolean)
    // A no-break space before each separator, so a line never starts with "·".
    .join("\u00a0· ");
  const postedText = "Discovered " + fmtPosted(job.first_seen_at, nowIso);

  // Per-job gen state
  const genState = gen[job.id];
  const gd = genData[job.id];
  const genErrorMsg = genError[job.id];
  const copyLabel = copiedId === job.id ? "Copied!" : "Copy text";

  // Per-job cover-letter state
  const coverState = coverGen[job.id];
  const coverGd = coverData[job.id];
  const coverErrorMsg = coverError[job.id];

  // Requirements
  const reqs = job.requirements ?? [];

  const benefits = job.benefits ?? [];

  // Apply link + full JD — both arrive on the lazy /api/jobs/[id] fetch, so they
  // pop in a beat after open (like the other detail-only fields). Collapsed by
  // default; toggle resets per job via key={job.id} on this component.
  const applyUrl = normalizeApplyUrl(job.ats, job.url);
  const fullJD = currentDescription ?? job.description;
  const [showJD, setShowJD] = useState(false);

  const showActions = applied || (hasReview && (job.human_override || isRejected || (isAuthed && job.verdict === "approve")));

  return (
    <VStack gap={6} className="job-detail">

      {/* ── HEADER: company disc, title and facts, fit ring ── */}
      <HStack gap={4} vAlign="start" className="job-detail__header">
        <span className="job-detail__logo" aria-hidden="true" style={{ background: logoBg }}>
          {initials}
        </span>

        <VStack gap={1} className="job-detail__title">
          <Heading level={1}>{job.title}</Heading>
          <Text color="secondary" weight="semibold">{metaLine}</Text>
          <HStack gap={2} wrap="wrap" vAlign="center" className="job-detail__facts">
            {job.role_category && <Badge label={job.role_category} />}
            {seniorityLabel && <Badge label={seniorityLabel} />}
            {job.headcount && <Badge label={`${job.headcount} people`} />}
            {payLabel && <Badge label={payLabel} />}
            <Text type="supporting" color="secondary" weight="semibold">
              {postedText}
              {lifecycleLabels(job.lifecycle, nowIso).map((label) => <span key={label}> · {label}</span>)}
            </Text>
          </HStack>
        </VStack>

        {/* Fit ring — only when reviewed. The arc is the score's own colour (lib/rolefit/fit.ts). */}
        {hasReview && (
          <div className="job-detail__ring">
            <svg data-fit-score-ring="review fit score" width="88" height="88" viewBox="0 0 88 88" aria-hidden="true">
              <circle cx="44" cy="44" r="34" fill="none" stroke="var(--color-background-muted)" strokeWidth="9" />
              <circle
                cx="44"
                cy="44"
                r="34"
                fill="none"
                stroke={c.strong}
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={CIRC.toFixed(1)}
                strokeDashoffset={ringOffset.toFixed(1)}
                transform="rotate(-90 44 44)"
              />
            </svg>
            <div className="job-detail__ring-label">
              <span className="job-detail__ring-score">{job.fit_score ?? "—"}</span>
              <span className="job-detail__ring-caption">FIT</span>
            </div>
          </div>
        )}
      </HStack>

      {/* Persisted applied status is readable even without a scored review. */}
      {showActions && (
        <HStack gap={3} vAlign="center" hAlign="end" wrap="wrap" className="job-detail__actions">
          {(job.human_override || isRejected) && <Badge variant="error" label="Rejected · you" />}
          {isAuthed && isRejected && onUnreject && (
            <ArmedButton variant="secondary" label="Un-reject" onClick={() => onUnreject(job)} />
          )}
          {applied && (
            <HStack as="span" gap={1} vAlign="center">
              <Badge variant="success" icon={<Icon icon={Check} size="sm" />} label="Applied · you" />
              {onUnapply && <ArmedButton variant="ghost" size="sm" label="Undo" onClick={() => onUnapply(job)} />}
            </HStack>
          )}
          {isAuthed && job.verdict === "approve" && !applied && !isRejected && (
            <ArmedButton variant="destructive" label="Reject" onClick={() => onReject?.(job)} />
          )}
          {/* Withheld while session-rejected so one click can't create the invalid
              applied+rejected state the board's reject gating guards against. */}
          {isAuthed && job.verdict === "approve" && !applied && !isRejected && (
            <ArmedButton variant="secondary" label="Mark as applied" icon={<Icon icon={Check} />} onClick={() => onMarkApplied(job)} />
          )}
        </HStack>
      )}

      {/* ── NOT YET REVIEWED branch ── */}
      {!hasReview && (
        <Card variant="muted" padding={5}>
          <VStack gap={1} hAlign="center">
            <Text weight="bold" color="secondary">Not yet reviewed</Text>
            <Text type="supporting" color="secondary" weight="medium">AI analysis for this role is pending.</Text>
          </VStack>
        </Card>
      )}

      {/* ── REVIEWED content ── */}
      {hasReview && (
        <>
          <ReviewPanel job={job} isAuthed={isAuthed} onCorrected={onCorrected} onEditingChange={onCorrectionEditingChange} />

          {/* ── Requirements: met (check) or not (warning), each in words ── */}
          {reqs.length > 0 && (
            <VStack gap={3}>
              <SectionTitle>What they&apos;re looking for</SectionTitle>
              <VStack gap={2}>
                {reqs.map((req) => (
                  <HStack key={req.text} gap={3} vAlign="center">
                    <span className="job-detail__mark" data-tone={req.met ? "success" : "warning"}>
                      <Icon icon={req.met ? Check : TriangleAlert} size="sm" label={req.met ? "Met" : "Not met"} />
                    </span>
                    <Text weight="medium">{req.text}</Text>
                  </HStack>
                ))}
              </VStack>
            </VStack>
          )}

          {/* ── Benefits (positive notes: success) ── */}
          {benefits.length > 0 && (
            <VStack gap={3}>
              <SectionTitle>Benefits</SectionTitle>
              <HStack gap={2} wrap="wrap">
                {benefits.map((b) => <Badge key={b} variant="success" label={b} />)}
              </HStack>
            </VStack>
          )}

          {/* ── About ── */}
          {job.about && (
            <VStack gap={2} className="job-detail__rule">
              <SectionTitle>About {job.company_name}</SectionTitle>
              <Text as="p" color="secondary" weight="medium">{job.about}</Text>
            </VStack>
          )}

          {/* Detail-fetch loading shimmer */}
          {detailState?.status === "loading" && <LoadingState label="Loading full job details" />}
          {/* Detail-fetch error */}
          {detailState?.status === "error" && (
            <ErrorState title="Couldn’t load full job details" description="The summary is still available. Try loading the full description again."
              action={onRetryDetail && <Button variant="ghost" label="Retry" onClick={onRetryDetail} />} />
          )}

        </>
      )}

      {hasApplication && (
          <ApplicationPanel
            allowGeneration={hasReview}
            job={job}
            isAuthed={isAuthed}
            resumeState={genState}
            resumeData={gd}
            resumeError={genErrorMsg}
            resumeStale={resumeStale}
            onGenerateResume={() => onGenerate(job)}
            onRegenerateResume={() => onGenerate(job)}
            onCopyResume={() => { if (gd) onCopy(job, gd); }}
            resumeCopyLabel={copyLabel}
            usingSample={false}
            onOpenProfile={onOpenProfile}
            coverState={coverState}
            coverData={coverGd}
            coverError={coverErrorMsg}
            onGenerateCover={() => onGenerateCover(job)}
            onRegenerateCover={() => onGenerateCover(job)}
            resumeInstructions={resumeInstructions[job.id] ?? ""}
            onResumeInstructionsChange={(v) => onResumeInstructionsChange(job.id, v)}
            coverInstructions={coverInstructions[job.id] ?? ""}
            onCoverInstructionsChange={(v) => onCoverInstructionsChange(job.id, v)}
            resumeInstructionsDirty={(resumeInstructions[job.id] ?? "").trim() !== (savedResumeInstructions[job.id] ?? "").trim()}
            resumeInstructionsApplied={
              genState !== "done" ? "none"
                : (resumeInstructions[job.id] ?? "").trim() === (pkg?.resumeInstructions ?? "").trim() ? "applied" : "pending"
            }
            onSaveResumeInstructions={() => onSaveResumeInstructions(job.id)}
            coverInstructionsDirty={(coverInstructions[job.id] ?? "").trim() !== (savedCoverInstructions[job.id] ?? "").trim()}
            coverInstructionsApplied={
              coverState !== "done" ? "none"
                : (coverInstructions[job.id] ?? "").trim() === (pkg?.coverLetterInstructions ?? "").trim() ? "applied" : "pending"
            }
            onSaveCoverInstructions={() => onSaveCoverInstructions(job.id)}
            coverEditedText={coverEdited[job.id] ?? null}
            onCoverEditSaved={onCoverEditSaved}
            onCoverEditReset={onCoverEditReset}
            onPrepare={() => onPrepare(job)}
            generating={generating}
            onCancelGeneration={onCancelGeneration}
            prepareStatus={prepareStatus}
            greenhouseQuestions={greenhouseQuestions}
            prefilledAnswers={pkg?.prefilledAnswers ?? null}
            status={pkg?.status ?? null}
            appliedAt={pkg?.appliedAt ?? null}
          />
      )}

      {pkg?.descriptionSnapshot && pkg.descriptionSnapshot !== fullJD && pkg.descriptionSnapshot !== (descriptionIsSaved ? job.description : null) && (
        <DetailDisclosure title="Saved application description">
          <Text as="p" className="job-detail__prose">{pkg.descriptionSnapshot}</Text>
        </DetailDisclosure>
      )}

      {(pkg?.prefilledAnswers != null || !hasReview) && currentQuestions && (
        <DetailDisclosure title="Current application questions">
          <VStack gap={2}>
            {pkg?.prefilledAnswers != null && <Text as="p">{pkg.questionsSnapshot ? "Saved answers above use the questions captured with your application." : "The historical question schema is unavailable. Saved answers are retained without borrowing the current questions."}</Text>}
            <List listStyle="disc" edge="flush" density="compact">
              {currentQuestions.questions.map((question, index) => <ListItem key={`${index}:${question.label}`} label={question.label} />)}
            </List>
          </VStack>
        </DetailDisclosure>
      )}

      {/* Full description and an Apply fallback for roles without an application
          panel. Retained unscored packages already have the panel's Apply link. */}
      {(fullJD || (!hasApplication && applyUrl)) && (
        <VStack gap={4} hAlign="start" className="job-detail__rule">
          {fullJD && (
            <>
              <Button
                variant="secondary"
                label={showJD ? "Hide full job description" : "Show full job description"}
                endContent={<Icon icon={showJD ? ChevronUp : ChevronDown} />}
                aria-expanded={showJD}
                onClick={() => setShowJD((v) => !v)}
              />
              {showJD && (
                <Text as="div" color="secondary" weight="medium" className="job-detail__prose">
                  {currentDescription && <p>Current job description</p>}
                  {fullJD}
                </Text>
              )}
            </>
          )}
          {descriptionIsSaved && job.description && job.description !== fullJD && (
            <DetailDisclosure title="Saved review description">
              <Text as="p" className="job-detail__prose">{job.description}</Text>
            </DetailDisclosure>
          )}
          {!hasApplication && applyUrl && <ApplyButton url={applyUrl} isAuthed={isAuthed} />}
        </VStack>
      )}
    </VStack>
  );
}
