"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { refreshSuggestedAction, setShortlistStateAction } from "@/app/actions/shortlist";
import { setStageAction } from "@/app/actions/tracker";
import { useGenerationTracker } from "@/components/generation/GenerationToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Alert, EmptyState } from "@/components/ui/SystemStates";
import { BrowseAll, type BrowseFilters, type BrowseRow } from "@/components/workspaces/BrowseAll";
import { ShortlistRowCard, type RowDocument, type RowDocuments } from "@/components/workspaces/ShortlistRowCard";
import { parseGenerationJob } from "@/lib/generationJobCodec";
import { jobPayloadNotice } from "@/lib/jobPayloadNotice";
import type { ShortlistRow, ShortlistState, Stage } from "@/lib/workspaces/types";

export type { BrowseFilters, BrowseRow, RowDocuments };

const GENERATE_FAILED = "That document couldn’t be started. Try again.";

/** The route's `error` string, when the response body carries one. */
function errorOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("error" in body)) return null;
  return typeof body.error === "string" && body.error !== "" && body.error.length <= 300 ? body.error : null;
}

const SECTIONS: Array<{ state: ShortlistState; title: string; empty: string }> = [
  { state: "suggested", title: "Suggested", empty: "No suggestions right now." },
  { state: "shortlisted", title: "Shortlisted", empty: "Nothing shortlisted yet." },
  { state: "later", title: "Later", empty: "Nothing saved for later." },
  { state: "skipped", title: "Skipped", empty: "Nothing skipped." },
];

/**
 * The shortlist workspace (plan Task 1.5): Suggested, Shortlisted, Later, Skipped
 * (collapsed) and Browse all. Triage is one tap and needs no chat. Two checked rows
 * enable Compare, which hands the pair to the agent page. A row's Generate résumé and
 * Generate cover letter post to /api/documents/generate; the generation runs in the
 * background and the global tracker follows it (busy button, toast, then a refresh).
 */
export function ShortlistBoard({
  rows,
  markers,
  stages = {},
  documents = {},
  browse,
  filters,
  browseError,
  skippedOpen = false,
}: {
  rows: ShortlistRow[];
  /** Job id to the id of the agent write that set the row, for its Undo. */
  markers: Record<string, number>;
  /** Job id to its tracker stage, for jobs already on /applications. */
  stages?: Record<string, Stage>;
  /** Job id to the tailored documents the user already has for it. */
  documents?: Record<string, RowDocuments>;
  browse: BrowseRow[];
  filters: BrowseFilters;
  browseError: boolean;
  /** Opens the Skipped section, which starts collapsed (the gallery fixture shows it open). */
  skippedOpen?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [checked, setChecked] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Generations whose request has not been answered yet, as "jobId:document".
  const [starting, setStarting] = useState<string[]>([]);
  const tracker = useGenerationTracker();

  // A generation this tab watched has finished: reload so the row shows what it now has.
  const settledSeq = tracker?.settledFeed?.seq ?? 0;
  useEffect(() => {
    if (settledSeq > 0) router.refresh();
  }, [settledSeq, router]);

  const run = (work: () => Promise<unknown>, failure: string) =>
    startTransition(async () => {
      setFailed(null);
      try {
        // The server actions already revalidatePath("/shortlist"), so their response
        // streams the fresh RSC tree without a redundant router.refresh() round-trip.
        await work();
      } catch {
        setFailed(failure);
      }
    });
  const setState = (jobId: string, state: ShortlistState, reasonCode?: string, reasonText?: string) =>
    run(
      () =>
        reasonCode === undefined
          ? setShortlistStateAction(jobId, state)
          : setShortlistStateAction(jobId, state, reasonCode, reasonText),
      "That change could not be saved. Try again.",
    );
  const refresh = () => run(() => refreshSuggestedAction(), "Suggestions could not be refreshed. Try again.");
  const startPreparing = (jobId: string) =>
    run(() => setStageAction(jobId, "preparing"), "That job could not be added to your applications. Try again.");
  const generate = async (jobId: string, document: RowDocument) => {
    const key = `${jobId}:${document}`;
    setFailed(null);
    setNotice(null);
    setStarting((current) => [...current, key]);
    try {
      const res = await fetch("/api/documents/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId, document }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.status !== 202) {
        setFailed(errorOf(body) ?? GENERATE_FAILED);
        return;
      }
      // A 202 is either "the posting's details are still being fetched" (nothing started,
      // nothing charged) or a started generation for the tracker to follow.
      const waiting = jobPayloadNotice(body);
      if (waiting !== null) {
        setNotice(waiting);
        return;
      }
      const generation = parseGenerationJob(typeof body === "object" && body !== null && "generation" in body ? body.generation : null);
      if (generation) tracker?.notifyStarted(generation);
      else tracker?.refresh();
    } catch {
      setFailed(GENERATE_FAILED);
    } finally {
      setStarting((current) => current.filter((k) => k !== key));
    }
  };
  // A full application prep writes both documents, so it busies both buttons.
  const isGenerating = (jobId: string, document: RowDocument) =>
    starting.includes(`${jobId}:${document}`) ||
    (tracker?.pending.some((j) => j.jobId === jobId && (j.kind === document || j.kind === "prepare")) ?? false);
  const toggle = (jobId: string, on: boolean) =>
    setChecked((current) => (on ? [...current.filter((id) => id !== jobId), jobId] : current.filter((id) => id !== jobId)));

  const byState = (state: ShortlistState) => rows.filter((r) => r.state === state);
  const compareHref =
    checked.length === 2 ? `/?compare=${checked.map((id) => encodeURIComponent(id)).join(",")}` : null;

  const renderRows = (list: ShortlistRow[]) => (
    <div className="rf-ws-list">
      {list.map((row) => (
        <ShortlistRowCard
          key={row.jobId}
          row={row}
          actionId={markers[row.jobId] ?? null}
          checked={checked.includes(row.jobId)}
          onCheck={(on) => toggle(row.jobId, on)}
          onSet={(state, code, text) => setState(row.jobId, state, code, text)}
          stage={stages[row.jobId] ?? null}
          onStartPreparing={() => startPreparing(row.jobId)}
          documents={documents[row.jobId]}
          generating={{ resume: isGenerating(row.jobId, "resume"), cover: isGenerating(row.jobId, "cover") }}
          onGenerate={(document) => void generate(row.jobId, document)}
          pending={pending}
        />
      ))}
    </div>
  );

  return (
    <div className="rf-ws-board">
      <div className="rf-ws-toolbar">
        {compareHref ? (
          <ButtonLink href={compareHref} variant="primary">
            Compare
          </ButtonLink>
        ) : (
          <Button disabled>Compare</Button>
        )}
        <span className="rf-ws-toolbar__hint">Check two rows to compare them with the agent.</span>
      </div>
      {failed && <Alert tone="danger">{failed}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
      {rows.length === 0 && (
        <EmptyState
          title="Nothing on your shortlist yet"
          description="Ask the agent to find roles that fit, or refresh suggestions from your finished reviews."
          action={<ButtonLink href="/">Ask the agent</ButtonLink>}
        />
      )}
      {SECTIONS.map((section) => {
        const list = byState(section.state);
        const heading = (
          <h2 className="rf-ws-section__title">
            {section.title} <span className="rf-ws-section__count">{list.length}</span>
          </h2>
        );
        if (section.state === "skipped") {
          return (
            <section key={section.state} className="rf-ws-section">
              <details className="rf-ws-disclosure" open={skippedOpen || undefined}>
                <summary className="rf-ws-disclosure__summary">{heading}</summary>
                {list.length === 0 ? <p className="rf-ws-section__empty">{section.empty}</p> : renderRows(list)}
              </details>
            </section>
          );
        }
        return (
          <section key={section.state} className="rf-ws-section">
            {heading}
            {section.state === "suggested" && list.length === 0 && (
              <div className="rf-ws-section__refresh">
                <Button variant="outline" onClick={refresh} disabled={pending}>
                  Refresh suggestions
                </Button>
              </div>
            )}
            {list.length === 0 ? <p className="rf-ws-section__empty">{section.empty}</p> : renderRows(list)}
          </section>
        );
      })}
      <section className="rf-ws-section">
        <h2 className="rf-ws-section__title">Browse all</h2>
        <BrowseAll
          rows={browse}
          filters={filters}
          error={browseError}
          pending={pending}
          onShortlist={(jobId) => setState(jobId, "shortlisted")}
        />
      </section>
    </div>
  );
}
