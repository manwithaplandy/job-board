"use client";

import { useState } from "react";
import { ArrowRight, Check, ChevronDown, ChevronUp, TriangleAlert } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { lifecycleLabels } from "@/lib/jobLifecycleState";
import type { JobReviewDetail, JobRow } from "@/lib/types";
import { fitColor, initialsOf, fmtPay, fmtPosted } from "@/lib/rolefit/fit";
import { displayEnumLabel } from "@/lib/rolefit/taxonomy";
import { applyUrl as normalizeApplyUrl } from "@/lib/rolefit/applyUrl";
import { ReviewPanel } from "./ReviewPanel";
import { ErrorState, LoadingState } from "@/components/ui/SystemStates";

// "Apply" link → the job's ATS posting. Opens a new tab; rel guards the opener.
function ApplyButton({ url }: { url: string }) {
  return (
    <Button
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      // Secondary: the header's "Sign up" is the public board's one main fill.
      variant="secondary"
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
  nowIso: string;
  detailState?: { status: "loading" } | { status: "error" } | { status: "done"; detail: JobReviewDetail } | undefined;
  onRetryDetail?: () => void;
}

export function JobDetail({ job, nowIso, detailState, onRetryDetail }: JobDetailProps) {
  const hasReview = job.fit_score != null;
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

  // Requirements
  const reqs = job.requirements ?? [];

  const benefits = job.benefits ?? [];

  // Apply link + full JD — both arrive on the lazy /api/jobs/[id] fetch, so they
  // pop in a beat after open (like the other detail-only fields). Collapsed by
  // default; toggle resets per job via key={job.id} on this component.
  const applyUrl = normalizeApplyUrl(job.ats, job.url);
  const fullJD = job.description;
  const [showJD, setShowJD] = useState(false);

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
          <ReviewPanel job={job} />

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
        </>
      )}

      {/* The description and apply link are still loading */}
      {detailState?.status === "loading" && <LoadingState label="Loading full job details" />}
      {/* The detail fetch failed */}
      {detailState?.status === "error" && (
        <ErrorState title="Couldn’t load full job details" description="The summary is still available. Try loading the full description again."
          action={onRetryDetail && <Button variant="ghost" label="Retry" onClick={onRetryDetail} />} />
      )}

      {/* Full description and the Apply link */}
      {(fullJD || applyUrl) && (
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
                  {fullJD}
                </Text>
              )}
            </>
          )}
          {applyUrl && <ApplyButton url={applyUrl} />}
        </VStack>
      )}
    </VStack>
  );
}
