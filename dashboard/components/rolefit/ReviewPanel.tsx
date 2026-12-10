import { TriangleAlert } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { JobRow } from "@/lib/types";

/** The AI review of one role, read-only: sub-scores, reasoning, red flags and skill gaps. */
export function ReviewPanel({ job }: { job: JobRow }) {
  // Sub-score bars
  const subScores: { label: string; value: number | null }[] = [
    { label: "Skills match", value: job.skills_score },
    { label: "Experience level", value: job.experience_score },
    { label: "Comp & seniority", value: job.comp_score },
  ];

  // Red flags / skill gaps
  const redFlags = job.red_flags ?? [];
  const skillGaps = job.skill_gaps ?? [];

  return (
    <Card className="review-panel">
      <VStack gap={4}>
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Badge variant="highlight" label="AI" />
          <Text weight="bold">Review</Text>
          {job.role_category && (
            <Text type="supporting" color="secondary" weight="semibold" className="review-panel__end">
              Auto-categorized · <Text type="inherit" weight="bold">{job.role_category}</Text>
            </Text>
          )}
        </HStack>

        {/* Sub-score bars: each a progress bar named by its label, with its percentage beside it. */}
        <VStack gap={2}>
          {subScores.map((r) =>
            r.value !== null ? (
              <HStack key={r.label} gap={3} vAlign="center">
                <Text type="supporting" color="secondary" weight="semibold" className="job-detail__subscore-label" aria-hidden="true">{r.label}</Text>
                <div className="job-detail__subscore-bar">
                  <ProgressBar label={r.label} isLabelHidden value={r.value} />
                </div>
                <Text type="supporting" weight="bold" className="job-detail__subscore-value" aria-hidden="true">{r.value}%</Text>
              </HStack>
            ) : null,
          )}
        </VStack>

        {job.reasoning && <Text as="p" type="large">{job.reasoning}</Text>}

        {/* Red flags (error tone) + skill gaps (warning tone), each under its own words. */}
        {(redFlags.length > 0 || skillGaps.length > 0) && (
          <HStack gap={6} wrap="wrap" className="job-detail__flags">
            {redFlags.length > 0 && (
              <VStack gap={2}>
                <Text type="supporting" weight="bold" color="inherit" className="job-detail__tone job-detail__caps" data-tone="error">Red flags</Text>
                {redFlags.map((flag) => (
                  <HStack key={flag} gap={2} vAlign="start">
                    <span className="job-detail__tone" data-tone="error"><Icon icon={TriangleAlert} size="sm" /></span>
                    <Text type="supporting">{flag}</Text>
                  </HStack>
                ))}
              </VStack>
            )}
            {skillGaps.length > 0 && (
              <VStack gap={2}>
                <Text type="supporting" weight="bold" color="inherit" className="job-detail__tone job-detail__caps" data-tone="warning">Skill gaps</Text>
                <HStack gap={1.5} wrap="wrap">
                  {skillGaps.map((gap) => <Badge key={gap} variant="warning" label={gap} />)}
                </HStack>
              </VStack>
            )}
          </HStack>
        )}
      </VStack>
    </Card>
  );
}
