"use client";

import { useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ArmedButton, useFocusReplacement } from "@/components/rolefit/detailControls";
import { AgentMarker } from "@/components/workspaces/AgentMarker";
import { JobLink } from "@/components/workspaces/JobLink";
import { SkipReasonPicker } from "@/components/workspaces/SkipReasonPicker";
import { FactList, MetaLine, RowActions, RowCard } from "@/components/workspaces/WorkspaceParts";
import { skipReasonLabel, STAGE_LABELS } from "@/lib/workspaces/labels";
import type { ShortlistRow, ShortlistState, Stage } from "@/lib/workspaces/types";

const TRIAGE: Array<{ state: Exclude<ShortlistState, "suggested" | "skipped">; label: string }> = [
  { state: "shortlisted", label: "Shortlist" },
  { state: "later", label: "Later" },
];

export function fitLabel(fit: number | null): string | null {
  return fit === null || !Number.isFinite(fit) ? null : `${Math.round(fit)} fit`;
}

export function ageLabel(days: number): string {
  if (days <= 0) return "New today";
  return days === 1 ? "1 day old" : `${days} days old`;
}

/**
 * One shortlist row: the posting link (from the database, never model text), the brief
 * why and risk, the skip reason, the agent marker, a compare checkbox, and one-tap
 * triage. Every text field renders as plain text. `onActed` runs as an action on this row
 * starts, so the board can keep focus on the row when the refresh moves it.
 */
export function ShortlistRowCard({
  row,
  actionId,
  checked,
  onCheck,
  onSet,
  stage = null,
  onStartPreparing,
  onActed,
  failure = null,
  pending,
}: {
  row: ShortlistRow;
  actionId: number | null;
  checked: boolean;
  onCheck: (checked: boolean) => void;
  onSet: (state: ShortlistState, reasonCode?: string, reasonText?: string) => void;
  /** The job's tracker stage when it is already on /applications. */
  stage?: Stage | null;
  /** Adds the job to the tracker at preparing (offered on Shortlisted and Later rows). */
  onStartPreparing?: () => void;
  /** Called as an action on this row starts (Undo, Skip, a triage press). */
  onActed?: () => void;
  /** The message of this row's failed action, shown after its actions. */
  failure?: string | null;
  pending: boolean;
}) {
  const canTrack = row.state === "shortlisted" || row.state === "later";
  const [picking, setPicking] = useState(false);
  // The Skip button and its picker replace each other; so do the picker and the actions row.
  const { arm: armSkip, takeFocus: skipTakesFocus } = useFocusReplacement();
  const titleId = `ws-row-${row.jobId.replace(/[^\w-]/g, "-")}`;
  const fit = fitLabel(row.fitScore);
  const reason = row.state === "skipped" ? skipReasonLabel(row.reasonCode) : null;
  const acted = (run: () => void) => () => {
    onActed?.();
    run();
  };
  return (
    <RowCard titleId={titleId} rowId={row.jobId} failure={failure}>
      <HStack gap={3} align="start">
        <div className="workspace-check">
          <CheckboxInput
            label={`Compare ${row.job.title}`}
            isLabelHidden
            value={checked}
            onChange={(on) => onCheck(on)}
          />
        </div>
        <StackItem size="fill">
          <VStack gap={1} className="workspace-plain-text">
            <JobLink id={titleId} url={row.job.url}>
              {row.job.title}
            </JobLink>
            <MetaLine>
              {row.job.company}
              {row.job.location ? ` · ${row.job.location}` : ""}
              {` · ${ageLabel(row.job.ageDays)}`}
            </MetaLine>
          </VStack>
        </StackItem>
        <HStack gap={2} wrap="wrap" justify="end">
          {fit && <Badge variant="highlight" label={fit} className="workspace-chip" />}
          {row.job.closed && <Badge variant="warning" label="Closed" className="workspace-chip" />}
        </HStack>
      </HStack>
      {(row.briefWhy || row.briefRisk) && (
        <FactList
          facts={[
            ...(row.briefWhy ? [{ label: "Why", value: row.briefWhy }] : []),
            ...(row.briefRisk ? [{ label: "Risk", value: row.briefRisk }] : []),
          ]}
        />
      )}
      {(reason || (row.setBy === "agent" && actionId !== null)) && (
        <HStack gap={2} align="center" wrap="wrap">
          {reason && <Badge label={reason} />}
          {reason && row.reasonText && (
            <Text type="supporting" className="workspace-plain-text">{row.reasonText}</Text>
          )}
          {row.setBy === "agent" && actionId !== null && <AgentMarker actionId={actionId} onUndone={onActed} />}
        </HStack>
      )}
      {picking ? (
        <SkipReasonPicker
          disabled={pending}
          autoFocus
          onCancel={() => {
            armSkip();
            setPicking(false);
          }}
          onPick={(code, text) => {
            // The picker goes: focus returns to Skip, so a failure leaves it on the row's control, not <body>.
            armSkip();
            setPicking(false);
            onActed?.();
            onSet("skipped", code, text);
          }}
        />
      ) : (
        <RowActions>
          {TRIAGE.filter((t) => t.state !== row.state).map((t) => (
            <ArmedButton
              key={t.state}
              variant="secondary"
              label={t.label}
              isDisabled={pending}
              onClick={acted(() => onSet(t.state))}
            />
          ))}
          {row.state !== "skipped" && (
            <ArmedButton
              ref={skipTakesFocus}
              variant="ghost"
              label="Skip"
              isDisabled={pending}
              onClick={() => setPicking(true)}
            />
          )}
          {canTrack && stage !== null && <Badge label={`Tracker: ${STAGE_LABELS[stage]}`} />}
          {canTrack && stage === null && onStartPreparing && (
            <ArmedButton
              variant="secondary"
              label="Start preparing"
              isDisabled={pending}
              onClick={acted(onStartPreparing)}
            />
          )}
        </RowActions>
      )}
    </RowCard>
  );
}
