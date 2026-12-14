"use client";

import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/VStack";
import { EmptyState } from "@/components/ui/SystemStates";
import { TrackerRow } from "@/components/workspaces/TrackerRow";
import { EmptyLine, SectionTitle } from "@/components/workspaces/WorkspaceParts";
import { useRestoreFocus } from "@/components/workspaces/useRestoreFocus";
import { STAGE_LABELS } from "@/lib/workspaces/labels";
import type { ApplicationRow, Stage } from "@/lib/workspaces/types";

const STAGE_ORDER = Object.keys(STAGE_LABELS) as Stage[];

/**
 * The application tracker (plan Task 1.6): one section per stage, preparing to closed,
 * each row with its history, documents and controls. Moving, noting and dating need no
 * chat.
 */
export function TrackerBoard({
  rows,
  markers,
}: {
  rows: ApplicationRow[];
  /** Job id to the id of the agent's latest stage write, for its Undo. */
  markers: Record<string, number>;
}) {
  const remember = useRestoreFocus(rows);
  if (rows.length === 0) {
    return (
      <VStack gap={6} data-workspace-board>
        <EmptyState
          title="No applications tracked yet"
          description="Choose Start preparing on a shortlisted job, mark a job applied on your board, or ask the agent to track one."
          action={<Button variant="primary" href="/shortlist" label="Open your shortlist" />}
        />
      </VStack>
    );
  }
  return (
    <VStack gap={6} data-workspace-board>
      {STAGE_ORDER.map((stage) => {
        const list = rows.filter((r) => r.stage === stage);
        return (
          <VStack as="section" key={stage} gap={3}>
            <SectionTitle count={list.length}>{STAGE_LABELS[stage]}</SectionTitle>
            {list.length === 0 ? (
              <EmptyLine>Nothing here.</EmptyLine>
            ) : (
              <VStack gap={3}>
                {list.map((row) => (
                  // Keyed on updatedAt too: the row seeds its controls from props, so a
                  // refresh that changed it (an Undo, another tab) remounts it fresh.
                  <TrackerRow
                    key={`${row.jobId}|${row.updatedAt}`}
                    row={row}
                    actionId={markers[row.jobId] ?? null}
                    onActed={() => remember(row.jobId)}
                  />
                ))}
              </VStack>
            )}
          </VStack>
        );
      })}
    </VStack>
  );
}
