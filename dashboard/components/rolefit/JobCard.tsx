"use client";
import React from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { SelectableCard } from "@astryxdesign/core/SelectableCard";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { lifecycleLabels } from "@/lib/jobLifecycleState";
import type { JobRow } from "@/lib/types";
import { fitColor, initialsOf, fmtPay } from "@/lib/rolefit/fit";
import { displayEnumLabel } from "@/lib/rolefit/taxonomy";

// Palette from the reference design's getBaseJobs() logoBg array (theme-local tokens).
const LOGO_COLORS = Array.from({ length: 16 }, (_, i) => `var(--logo-${i + 1})`);

function logoColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = ((h * 31) + name.charCodeAt(i)) >>> 0;
  return LOGO_COLORS[h % LOGO_COLORS.length];
}

export interface JobCardProps {
  job: JobRow;
  selected: boolean;
  onSelect: (id: string) => void;
  // Hover/focus-revealed "Reject" pill on the card (#14, redesigned 2026-07-17: labeled
  // pill at the end of the chips row - see board-layout.css). Absent -> not rendered.
  onReject?: (id: string) => void;
  // Live population: TRUE for ~2.6s after this row streamed in mid-review — plays the
  // pop-in + arrival-glow entrance (board-layout.css, [data-arrival]).
  isNew?: boolean;
  nowIso?: string;
}

/**
 * One role in the board's list: an Astryx SelectableCard (a card over a visually hidden
 * checkbox, so Tab reaches each card and Space or Enter selects it). Selecting a card opens it
 * in the detail pane; pressing the selected card again keeps it selected. The selected card
 * takes the theme's selection ring (plum in light, lilac in dark). The checkbox's name is the
 * title, company line and fit ("92% fit", or "Not yet reviewed").
 */
export const JobCard = React.memo(function JobCard({ job, selected, onSelect, onReject, isNew, nowIso }: JobCardProps) {
  // A null fit_score means "not yet reviewed" — same gate JobDetail uses (`hasReview`).
  // fitColor(0) bottoms out at the red end of its red→green scale, so an unscored card
  // would read as a misleading RED. Instead it takes the muted card and a neutral badge, as
  // JobDetail's "Not yet reviewed" card does; scored cards keep the fitColor badge.
  const hasReview = job.fit_score != null;
  const c = fitColor(job.fit_score ?? 0);
  const initials = initialsOf(job.company_name);
  const payLabel = fmtPay(job);
  // "unknown" is a real taxonomy value (lib/rolefit/taxonomy.ts) — displayEnumLabel hides
  // it (returns null → chip omitted, the render guards on truthiness) and Title-Cases the
  // rest. Shared with JobDetail's arrangement + seniority so the treatments can't drift.
  const remoteLabel = displayEnumLabel(
    job.work_arrangement ?? (job.remote === true ? "remote" : null));
  const companyLine = [job.company_name, job.location].filter(Boolean).join(" · ");
  const fitLabel = hasReview ? `${job.fit_score}% fit` : "Not yet reviewed";
  const chips = [
    ...lifecycleLabels(job.lifecycle, nowIso ?? new Date().toISOString()),
    payLabel, remoteLabel, job.role_category,
  ].filter((chip): chip is string => Boolean(chip));

  return (
    <SelectableCard
      label={[job.title, companyLine, fitLabel].filter(Boolean).join(", ")}
      isSelected={selected}
      // A standalone SelectableCard toggles; the board's selection is single and never
      // cleared by pressing the selected card, so any press selects this card.
      onChange={() => onSelect(job.id)}
      variant={hasReview ? "default" : "muted"}
      padding={3}
      className="job-card"
      data-job-card=""
      data-job-id={job.id}
      data-arrival={isNew ? "" : undefined}
    >
      <HStack gap={3} vAlign="start">
        <span className="job-card__logo" aria-hidden="true" style={{ background: logoColor(job.company_name) }}>
          {initials}
        </span>
        <VStack gap={1} className="job-card__content">
          <HStack gap={2} vAlign="start">
            <Text as="div" weight="bold" maxLines={1} hasTruncateTooltip={false} className="job-card__title">{job.title}</Text>
            <span
              className="job-card__fit"
              aria-hidden="true"
              style={hasReview ? { background: c.strong, color: c.textOn } : undefined}
            >
              {job.fit_score ?? "—"}
            </span>
          </HStack>
          <Text type="supporting" color="secondary" maxLines={1} hasTruncateTooltip={false}>{companyLine}</Text>
          <div className="job-card__footer">
            <div className="job-card__chips">
              {chips.map((chip) => <Badge key={chip} label={chip} />)}
            </div>
            {onReject && (
              <Button
                label="Reject"
                aria-label={`Reject ${job.title}`}
                variant="secondary"
                size="sm"
                className="job-card__reject"
                onClick={(e) => {
                  e.stopPropagation();
                  onReject(job.id);
                }}
              />
            )}
          </div>
        </VStack>
      </HStack>
    </SelectableCard>
  );
});
