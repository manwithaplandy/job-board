"use client";

import { useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Announce, ArmedButton, StableLabel, useFocusReplacement } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";
import { AgentMarker } from "@/components/workspaces/AgentMarker";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { JobLink } from "@/components/workspaces/JobLink";
import { SkipReasonPicker } from "@/components/workspaces/SkipReasonPicker";
import { FactList, MetaLine, RowActions, RowCard } from "@/components/workspaces/WorkspaceParts";
import { skipReasonLabel, STAGE_LABELS } from "@/lib/workspaces/labels";
import type { ShortlistRow, ShortlistState, Stage } from "@/lib/workspaces/types";

const TRIAGE: Array<{ state: Exclude<ShortlistState, "suggested" | "skipped">; label: string }> = [
  { state: "shortlisted", label: "Shortlist" },
  { state: "later", label: "Later" },
];

/** A document the card can generate for its job. */
export type RowDocument = "resume" | "cover";
/** Per document: whether the job has one, or whether one is being written now. */
export type RowDocuments = Record<RowDocument, boolean>;

const DOCUMENTS: Array<{ document: RowDocument; label: string }> = [
  { document: "resume", label: "résumé" },
  { document: "cover", label: "cover letter" },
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
 * why and risk, the skip reason, the agent marker, a compare checkbox, one-tap triage,
 * and Generate résumé / Generate cover letter for an open posting the user has not
 * skipped. Generating again replaces the job's document, so that asks in the row first.
 * Every text field renders as plain text. `onActed` runs as an action on this row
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
  documents,
  generating,
  onGenerate,
  onActed,
  failure = null,
  documentsFailure = null,
  notice = null,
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
  /** Which tailored documents the job already has (the buttons then read Regenerate). */
  documents?: RowDocuments;
  /** Which documents are being written now (their buttons show as busy). */
  generating?: RowDocuments;
  /** Starts one document's generation; without it the card offers none. */
  onGenerate?: (document: RowDocument) => void;
  /** Called as an action on this row starts (Undo, Skip, a triage press). */
  onActed?: () => void;
  /** The message of this row's failed action (triage, Skip, Start preparing), shown after those actions. */
  failure?: string | null;
  /** The message of a generation that could not start, shown after the document buttons. */
  documentsFailure?: string | null;
  /** A note about this row's last request that is not a failure (the posting's details are still being fetched). */
  notice?: string | null;
  pending: boolean;
}) {
  const canTrack = row.state === "shortlisted" || row.state === "later";
  // Offered for an open posting the user has not skipped.
  const generate = onGenerate !== undefined && row.state !== "skipped" && !row.job.closed ? onGenerate : null;
  const [picking, setPicking] = useState(false);
  // The document whose replacement is being confirmed, and the one last asked about (its button takes focus back).
  const [replacing, setReplacing] = useState<RowDocument | null>(null);
  const [asked, setAsked] = useState<RowDocument | null>(null);
  // The Skip button and its picker replace each other; so do the picker and the actions row.
  const { arm: armSkip, takeFocus: skipTakesFocus } = useFocusReplacement();
  // A Regenerate button and its confirmation replace each other: focus goes to Cancel, then back to the button.
  const { arm: armDocuments, takeFocus: documentsTakeFocus } = useFocusReplacement();
  const titleId = `ws-row-${row.jobId.replace(/[^\w-]/g, "-")}`;
  const fit = fitLabel(row.fitScore);
  const reason = row.state === "skipped" ? skipReasonLabel(row.reasonCode) : null;
  const acted = (run: () => void) => () => {
    onActed?.();
    run();
  };
  const busy = DOCUMENTS.filter((d) => generating?.[d.document] === true).map((d) => `the ${d.label}`);
  return (
    <RowCard titleId={titleId} rowId={row.jobId} failure={documentsFailure}>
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
      {/* Beside the actions that failed, not after the document buttons below them. */}
      {failure && <InlineAlert>{failure}</InlineAlert>}
      {generate && !picking && replacing !== null && (
        <VStack gap={2} className="workspace-confirm">
          <Text as="p">
            {`Replace the ${DOCUMENTS.find((d) => d.document === replacing)?.label} you have for this job? It uses one generation from your monthly allowance.`}
          </Text>
          <RowActions>
            <ArmedButton
              variant="secondary"
              label="Regenerate"
              onClick={() => {
                armDocuments();
                setReplacing(null);
                generate(replacing);
              }}
            />
            <Button
              ref={documentsTakeFocus}
              variant="ghost"
              label="Cancel"
              onClick={() => {
                armDocuments();
                setReplacing(null);
              }}
            />
          </RowActions>
        </VStack>
      )}
      {generate && !picking && replacing === null && (
        <div role="group" aria-label={`Documents for ${row.job.title}`}>
          <RowActions>
            {DOCUMENTS.map(({ document, label }) => {
              const exists = documents?.[document] === true;
              const busy = generating?.[document] === true;
              // Everything the button ever says, in one box as wide as the longest (StableLabel): the button beside
              // it does not move when "Generate" becomes "Regenerate", and a busy button keeps words on the page
              // (Astryx's own loading state would leave a spinner alone). Busy, it is named for what it is doing,
              // stays focusable and withholds the press (Task M fix round 1, D9).
              const words = [`Generate ${label}`, `Regenerate ${label}`, `Generating ${label}…`] as const;
              const shown = busy ? words[2] : words[exists ? 1 : 0];
              return (
                <ArmedButton
                  key={document}
                  ref={document === asked ? documentsTakeFocus : undefined}
                  variant="secondary"
                  label={shown}
                  aria-busy={busy || undefined}
                  aria-disabled={busy || undefined}
                  onClick={(event) => {
                    if (busy) {
                      event.preventDefault();
                      return;
                    }
                    if (!exists) {
                      generate(document);
                      return;
                    }
                    armDocuments();
                    setAsked(document);
                    setReplacing(document);
                  }}
                >
                  <StableLabel shown={shown} all={words} />
                </ArmedButton>
              );
            })}
            {/* Armed too: when the confirmation closes, this link can come back under a double tap's second tap. */}
            {(documents?.resume || documents?.cover) && <ArmedButton variant="ghost" href="/documents" label="View documents" />}
          </RowActions>
        </div>
      )}
      {/* Outside the buttons: Astryx's own "Loading" sits inside the busy one and does not say what is being written. */}
      {generate && <Announce>{busy.length > 0 ? `Generating ${busy.join(" and ")}` : ""}</Announce>}
      {notice && <Alert tone="info">{notice}</Alert>}
    </RowCard>
  );
}
