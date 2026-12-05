"use client";

import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Badge } from "@/components/ui/Panel";
import { JobLink } from "@/components/workspaces/JobLink";
import { SkipReasonPicker } from "@/components/workspaces/SkipReasonPicker";
import { ageLabel, fitLabel } from "@/components/workspaces/ShortlistRowCard";
import { own, payLabel } from "@/components/agent/blocks/shared";
import type { BlockRows, OnIntent } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import {
  computeWeightedRank,
  hasSignificantWeightShift,
  resolveWeights,
  type ResolvedWeights,
} from "@/lib/agent/surfaces/native/ranking";
import type { ReactiveSection, ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { POSTING_CLOSED, POSTING_GONE } from "./liveStates";

type TradeoffMatrix = Extract<ReactiveSection, { type: "TradeoffMatrix" }>;

export const TRADEOFF_ADJUST = "Adjust priorities";

const WEIGHT_FIELDS: ReadonlyArray<{ key: keyof ResolvedWeights; label: string }> = [
  { key: "fit", label: "Overall fit" },
  { key: "remote", label: "Remote flexibility" },
  { key: "pay", label: "Compensation" },
  { key: "requirements", label: "Requirements met" },
];

function companyMonogram(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || "JB";
}

function logoClass(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return `rf-native-logo--${(h % 16) + 1}`;
}

const NO_OPTIMISTIC: Record<string, "shortlisted" | "later" | "skipped"> = {};

export function TradeoffMatrixSection({
  section,
  gathered,
  rows,
  state,
  initialWeights: payloadInitialWeights,
  onStateChange,
  onIntent,
  onSteer,
}: {
  section: TradeoffMatrix;
  gathered: GatheredData;
  rows: BlockRows;
  state: ReactiveSurfaceState;
  initialWeights?: ReactiveSurfaceState["weights"];
  onStateChange: (patch: Partial<ReactiveSurfaceState>) => void;
  onIntent: OnIntent;
  onSteer?: (text: string) => void;
}) {
  const sliderIdPrefix = useId();
  const slidersId = `${sliderIdPrefix}-sliders`;
  const [slidersOpen, setSlidersOpen] = useState(false);
  const initialWeights = useMemo<ResolvedWeights>(() => resolveWeights(payloadInitialWeights), [payloadInitialWeights]);
  // Optimistic shortlist states bridge a press to the next live read, never past it: they hold only
  // for the gathered data they were set against. A refresh (after the write, a refusal, a failure or
  // an undo) delivers new gathered data and the database value shows, whatever it is.
  const [optimistic, setOptimistic] = useState<{ base: GatheredData; states: Record<string, "shortlisted" | "later" | "skipped"> }>(
    () => ({ base: gathered, states: {} }),
  );
  const optimisticShortlist = optimistic.base === gathered ? optimistic.states : NO_OPTIMISTIC;
  const setOptimisticShortlist = (jobId: string, next: "shortlisted" | "later" | "skipped") =>
    setOptimistic((prev) => ({ base: gathered, states: { ...(prev.base === gathered ? prev.states : {}), [jobId]: next } }));
  /** Sends a shortlist intent; an action that was not carried out drops its optimistic state at once. */
  const sendShortlist = (
    jobId: string,
    next: "shortlisted" | "later" | "skipped",
    extra: { reasonCode?: string; reasonText?: string } = {},
  ) => {
    setOptimisticShortlist(jobId, next);
    const carried = onIntent({ name: "shortlist.set", jobId, state: next, ...extra });
    if (!carried) return;
    void carried.then((ok) => {
      if (ok) return;
      setOptimistic((prev) => {
        if (prev.states[jobId] !== next) return prev;
        const states = { ...prev.states };
        delete states[jobId];
        return { ...prev, states };
      });
    });
  };

  const [pickingSkipFor, setPickingSkipFor] = useState<string | null>(null);
  const [memoPromptDismissed, setMemoPromptDismissed] = useState(false);

  const weights = useMemo(() => resolveWeights(state.weights), [state.weights]);
  const remoteOnly = state.remoteOnly ?? false;
  const hideFlagged = state.hideFlagged ?? false;

  const ranked = useMemo(
    () =>
      computeWeightedRank(section.jobIds, gathered, weights, {
        remoteOnly,
        hideFlagged,
        payFloor: section.payFloor,
      }),
    [section.jobIds, section.payFloor, gathered, weights, remoteOnly, hideFlagged],
  );

  // computeWeightedRank skips an id with no readable row; each such id the section names is
  // listed after the ranked rows as gone, so a deleted posting is never silently dropped.
  const goneJobIds = useMemo(
    () => [...new Set(section.jobIds.filter((id) => rows.missingJobs?.includes(id)))],
    [section.jobIds, rows.missingJobs],
  );

  const shifted = hasSignificantWeightShift(initialWeights, weights);
  const showSliders = section.showWeightSliders !== false;

  const setWeight = (key: keyof ResolvedWeights, value: number) => {
    onStateChange({ weights: { ...weights, [key]: value } });
  };

  const shortlistStateFor = (jobId: string): string | null => {
    if (optimisticShortlist[jobId]) return optimisticShortlist[jobId];
    // The host reads each named job's current state apart from the record's membership
    // (rows.shortlistStates); without it (a gallery fixture) the record's rows are all there is.
    if (rows.shortlistStates) return own(rows.shortlistStates, jobId);
    return gathered.shortlist.find((s) => s.jobId === jobId)?.state ?? null;
  };

  const handleShortlist = (jobId: string, nextState: "shortlisted" | "later") => {
    sendShortlist(jobId, nextState);
  };

  return (
    <section className="rf-native-section rf-native-matrix" aria-label="Job comparison matrix">
      {showSliders && (
        <div className="rf-native-controls" data-expanded={slidersOpen ? "true" : "false"}>
          <div className="rf-native-controls__head">
            <span className="rf-native-controls__title">
              <Icon name="sliders" size={16} />
              <span>Priority weights</span>
            </span>
            <div className="rf-native-controls__toggles">
              {/* Shown only in a narrow pane (container query in native.css); the sliders stay in the DOM. */}
              <Button
                variant="outline"
                size="sm"
                className="rf-native-controls__adjust"
                aria-expanded={slidersOpen}
                aria-controls={slidersId}
                onClick={() => setSlidersOpen((open) => !open)}
              >
                {TRADEOFF_ADJUST}
              </Button>
              <Button
                variant={remoteOnly ? "primary" : "outline"}
                size="sm"
                aria-pressed={remoteOnly}
                onClick={() => onStateChange({ remoteOnly: !remoteOnly })}
              >
                Remote only
              </Button>
              <Button
                variant={hideFlagged ? "primary" : "outline"}
                size="sm"
                aria-pressed={hideFlagged}
                onClick={() => onStateChange({ hideFlagged: !hideFlagged })}
              >
                Exclude red flags
              </Button>
              {shifted && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onStateChange({ weights: { ...initialWeights } })}
                >
                  Reset weights
                </Button>
              )}
            </div>
          </div>
          <div id={slidersId} className="rf-native-sliders">
            {WEIGHT_FIELDS.map(({ key, label }) => (
              <div key={key} className="rf-native-slider" data-ui-contract-composite="true">
                <div className="rf-native-slider__top">
                  <label htmlFor={`${sliderIdPrefix}-${key}`} className="rf-native-slider__label">
                    {label}
                  </label>
                  <span className="rf-native-slider__val">{`${weights[key]}%`}</span>
                </div>
                <input
                  id={`${sliderIdPrefix}-${key}`}
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={weights[key]}
                  aria-valuetext={`${weights[key]} percent`}
                  className="rf-native-slider__input"
                  onChange={(e) => setWeight(key, Number(e.target.value))}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {ranked.length === 0 && goneJobIds.length === 0 && (
        <p className="rf-native-empty">No jobs match the active filters. Turn off a filter to see all compared roles.</p>
      )}
      {(ranked.length > 0 || goneJobIds.length > 0) && (
        <ol className="rf-native-matrix__list">
          {ranked.map((row, idx) => {
            const pay = payLabel(row.review);
            const baseFit = fitLabel(row.review?.fitScore ?? null);
            const currentState = shortlistStateFor(row.jobId);
            const isShortlisted = currentState === "shortlisted";
            const review = own(gathered.reviews, row.jobId);
            const reqs = review?.requirements ?? [];
            return (
              <li key={row.jobId} className="rf-native-job-row" data-job-id={row.jobId}>
                <div className="rf-native-job-row__top">
                  <div className="rf-native-job-row__id">
                    <span className={`rf-native-logo ${logoClass(row.job.company)}`} aria-hidden="true">
                      {companyMonogram(row.job.company)}
                    </span>
                    <div className="rf-native-job-row__meta-wrap">
                      <div className="rf-native-job-row__title-line">
                        <span className="rf-native-rank" data-rank={idx + 1}>{`#${idx + 1}`}</span>
                        <JobLink url={row.job.url}>{row.job.title}</JobLink>
                        {row.job.closed && <Badge tone="warning">{POSTING_CLOSED}</Badge>}
                      </div>
                      <p className="rf-native-job-row__meta">
                        <span>{row.job.company}</span>
                        {row.job.location && <span>{row.job.location}</span>}
                        {review?.workArrangement &&
                          review.workArrangement.trim().toLowerCase() !== (row.job.location ?? "").trim().toLowerCase() && (
                            <span>{review.workArrangement}</span>
                          )}
                        <span>{ageLabel(row.job.ageDays)}</span>
                        {row.totalReqs > 0 && <span>{`${row.metCount}/${row.totalReqs} requirements`}</span>}
                      </p>
                    </div>
                  </div>
                  <div className="rf-native-job-row__right">
                    <div className="rf-native-score-cluster">
                      <span className="rf-native-score-cluster__composite">{`${row.compositeScore} score`}</span>
                      {baseFit && <span className="rf-native-score-cluster__base">{`Base ${baseFit}`}</span>}
                    </div>
                  </div>
                </div>

                {(pay || row.salaryBand) && (
                  <div className="rf-native-pay-band">
                    <div className="rf-native-pay-band__labels">
                      <span className="rf-native-pay-band__caption">
                        {section.payFloor ? `Compensation vs $${Math.round(section.payFloor / 1000)}k floor` : "Listed compensation"}
                      </span>
                      <span className="rf-native-pay-band__val">{pay ?? "Not listed"}</span>
                    </div>
                    {row.salaryBand && (
                      <div className="rf-native-pay-band__track" aria-hidden="true">
                        {row.salaryBand.floorPct !== null && (
                          <span
                            className="rf-native-pay-band__floor"
                            data-ui-contract-geometry="data-viz"
                            style={{ left: `${row.salaryBand.floorPct}%` }}
                          />
                        )}
                        <span
                          className="rf-native-pay-band__fill"
                          data-ui-contract-geometry="data-viz"
                          style={{ left: `${row.salaryBand.startPct}%`, width: `${row.salaryBand.widthPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {reqs.length > 0 && (
                  <div className="rf-native-job-row__field">
                    <span className="rf-native-job-row__label" aria-hidden="true">Requirements</span>
                  <ul className="rf-native-pills" aria-label={`Requirements for ${row.job.title}`}>
                    {reqs.slice(0, 5).map((q, k) => (
                      <li key={k} className={`rf-native-pill ${q.met ? "rf-native-pill--met" : "rf-native-pill--gap"}`}>
                        <Icon name={q.met ? "check" : "warning"} size={16} />
                        <span>{q.text}</span>
                      </li>
                    ))}
                  </ul>
                  </div>
                )}

                {review && review.redFlags.length > 0 && (
                  <div className="rf-native-job-row__field">
                    <span className="rf-native-job-row__label" aria-hidden="true">Red flags</span>
                    <p className="rf-native-flags">
                      <Icon name="alert-triangle" size={16} />
                      <span>{review.redFlags.join(" · ")}</span>
                    </p>
                  </div>
                )}

                {pickingSkipFor === row.jobId ? (
                  <SkipReasonPicker
                    onCancel={() => setPickingSkipFor(null)}
                    onPick={(reasonCode, reasonText) => {
                      setPickingSkipFor(null);
                      sendShortlist(row.jobId, "skipped", { reasonCode, ...(reasonText ? { reasonText } : {}) });
                    }}
                  />
                ) : (
                  <div className="rf-native-actions" role="group" aria-label={`Actions for ${row.job.title}`}>
                    <Button
                      variant={isShortlisted ? "primary" : "outline"}
                      size="sm"
                      aria-pressed={isShortlisted}
                      onClick={() => handleShortlist(row.jobId, "shortlisted")}
                    >
                      <Icon name="star" size={16} />
                      <span>{isShortlisted ? "Shortlisted" : "Shortlist"}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleShortlist(row.jobId, "later")}
                    >
                      {currentState === "later" ? "Saved for later" : "Later"}
                    </Button>
                    <Button variant="ghost" size="sm" className="rf-native-skip-btn" onClick={() => setPickingSkipFor(row.jobId)}>
                      Skip
                    </Button>
                    {!row.job.closed && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onIntent({ name: "application.prepare", jobId: row.jobId })}
                      >
                        Prepare application
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
          {goneJobIds.map((jobId) => (
            <li key={jobId} className="rf-native-job-row" data-job-id={jobId}>
              <p className="rf-native-empty">{POSTING_GONE}</p>
            </li>
          ))}
        </ol>
      )}

      {section.verdict && <p className="rf-native-verdict">{section.verdict}</p>}

      {shifted && !memoPromptDismissed && onSteer && (
        <div className="rf-native-memo-bridge" role="status">
          <p className="rf-native-memo-bridge__text">
            You adjusted your priority weights. Ask the assistant to propose saving these priorities to your Search Memo?
          </p>
          <div className="rf-native-actions">
            <Button
              size="sm"
              onClick={() => {
                setMemoPromptDismissed(true);
                onSteer(
                  `Update what I'm looking for to reflect these priorities: fit ${weights.fit}%, remote ${weights.remote}%, compensation ${weights.pay}%, requirements ${weights.requirements}%.`,
                );
              }}
            >
              Ask agent to save priorities
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setMemoPromptDismissed(true)}>
              Keep temporary
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
