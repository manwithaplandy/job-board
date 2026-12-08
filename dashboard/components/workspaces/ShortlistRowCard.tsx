"use client";

import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Panel";
import { AgentMarker } from "@/components/workspaces/AgentMarker";
import { JobLink } from "@/components/workspaces/JobLink";
import { SkipReasonPicker } from "@/components/workspaces/SkipReasonPicker";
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
 * Every text field renders as plain text.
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
  pending: boolean;
}) {
  const canTrack = row.state === "shortlisted" || row.state === "later";
  // Offered for an open posting the user has not skipped.
  const generate = onGenerate !== undefined && row.state !== "skipped" && !row.job.closed ? onGenerate : null;
  const [picking, setPicking] = useState(false);
  const [replacing, setReplacing] = useState<RowDocument | null>(null);
  const titleId = `ws-row-${row.jobId.replace(/[^\w-]/g, "-")}`;
  const fit = fitLabel(row.fitScore);
  const reason = row.state === "skipped" ? skipReasonLabel(row.reasonCode) : null;
  return (
    <article className="rf-ws-row" aria-labelledby={titleId}>
      <div className="rf-ws-row__head">
        <label
          className="rf-ws-check"
          data-ui-contract-composite="native checkbox keeps keyboard/AT support; layout lives in shared CSS"
        >
          <input type="checkbox" checked={checked} onChange={(event) => onCheck(event.currentTarget.checked)} />
          <span className="sr-only">Compare {row.job.title}</span>
        </label>
        <div className="rf-ws-row__title">
          <JobLink id={titleId} url={row.job.url}>
            {row.job.title}
          </JobLink>
          <p className="rf-ws-row__meta">
            {row.job.company}
            {row.job.location ? ` · ${row.job.location}` : ""}
            {` · ${ageLabel(row.job.ageDays)}`}
          </p>
        </div>
        <div className="rf-ws-row__badges">
          {fit && <Badge tone="accent">{fit}</Badge>}
          {row.job.closed && <Badge tone="warning">Closed</Badge>}
        </div>
      </div>
      {(row.briefWhy || row.briefRisk) && (
        <dl className="rf-ws-row__brief">
          {row.briefWhy && (
            <div>
              <dt>Why</dt>
              <dd>{row.briefWhy}</dd>
            </div>
          )}
          {row.briefRisk && (
            <div>
              <dt>Risk</dt>
              <dd>{row.briefRisk}</dd>
            </div>
          )}
        </dl>
      )}
      {(reason || (row.setBy === "agent" && actionId !== null)) && (
        <div className="rf-ws-row__status">
          {reason && <Badge tone="neutral">{reason}</Badge>}
          {reason && row.reasonText && <span className="rf-ws-row__reason-text">{row.reasonText}</span>}
          {row.setBy === "agent" && actionId !== null && <AgentMarker actionId={actionId} />}
        </div>
      )}
      {picking ? (
        <SkipReasonPicker
          disabled={pending}
          onCancel={() => setPicking(false)}
          onPick={(code, text) => {
            setPicking(false);
            onSet("skipped", code, text);
          }}
        />
      ) : (
        <div className="rf-ws-row__actions">
          {TRIAGE.filter((t) => t.state !== row.state).map((t) => (
            <Button key={t.state} variant="outline" size="sm" disabled={pending} onClick={() => onSet(t.state)}>
              {t.label}
            </Button>
          ))}
          {row.state !== "skipped" && (
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => setPicking(true)}>
              Skip
            </Button>
          )}
          {canTrack && stage !== null && <Badge tone="neutral">{`Tracker: ${STAGE_LABELS[stage]}`}</Badge>}
          {canTrack && stage === null && onStartPreparing && (
            <Button variant="primary" size="sm" disabled={pending} onClick={onStartPreparing}>
              Start preparing
            </Button>
          )}
        </div>
      )}
      {generate && !picking && replacing !== null && (
        <div className="rf-ws-confirm">
          <p className="rf-ws-confirm__text">
            {`Replace the ${DOCUMENTS.find((d) => d.document === replacing)?.label} you have for this job? It uses one generation from your monthly allowance.`}
          </p>
          <div className="rf-ws-row__actions">
            <Button
              size="sm"
              onClick={() => {
                setReplacing(null);
                generate(replacing);
              }}
            >
              Regenerate
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setReplacing(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {generate && !picking && replacing === null && (
        <div className="rf-ws-row__actions" role="group" aria-label={`Documents for ${row.job.title}`}>
          {DOCUMENTS.map(({ document, label }) => {
            const exists = documents?.[document] === true;
            return (
              <Button
                key={document}
                variant="outline"
                size="sm"
                loading={generating?.[document] === true}
                loadingLabel={`Generating the ${label}`}
                onClick={() => (exists ? setReplacing(document) : generate(document))}
              >
                {`${exists ? "Regenerate" : "Generate"} ${label}`}
              </Button>
            );
          })}
          {(documents?.resume || documents?.cover) && (
            <ButtonLink href="/documents" variant="ghost" size="sm">
              View documents
            </ButtonLink>
          )}
        </div>
      )}
    </article>
  );
}
