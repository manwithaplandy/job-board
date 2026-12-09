"use client";

import { useId, useMemo, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Slider } from "@astryxdesign/core/Slider";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Check, SlidersHorizontal, Star, TriangleAlert } from "lucide-react";
import { CHART_COLOR } from "@/components/analytics/chartColors";
import { StableLabel } from "@/components/rolefit/detailControls";
import { JobLink } from "@/components/workspaces/JobLink";
import { SkipReasonPicker } from "@/components/workspaces/SkipReasonPicker";
import { ageLabel, fitLabel } from "@/components/workspaces/ShortlistRowCard";
import { own, payLabel, pressedMark } from "@/components/agent/blocks/shared";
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
import { NativeEmpty, NativeSection, NativeVerdict } from "./NativeParts";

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

/** Which of the sixteen logo colours (--logo-1 to --logo-16) a company's monogram takes. */
function logoIndex(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return (h % 16) + 1;
}

/** A weight as the slider shows and speaks it ("80%"). */
const percent = (value: number) => `${value}%`;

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
    <NativeSection label="Job comparison matrix">
      {showSliders && (
        <div className="native-controls" data-expanded={slidersOpen ? "true" : "false"}>
          <HStack gap={2} wrap="wrap" justify="between" vAlign="center">
            <HStack as="span" gap={2} vAlign="center">
              <Icon icon={SlidersHorizontal} size="sm" color="secondary" />
              <Text type="label" color="secondary">
                Priority weights
              </Text>
            </HStack>
            <HStack gap={2} wrap="wrap">
              {/* Shown only in a narrow pane (container query in native-layout.css); the sliders stay in the DOM. */}
              <Button
                variant="secondary"
                size="sm"
                className="native-controls__adjust"
                label={TRADEOFF_ADJUST}
                aria-expanded={slidersOpen}
                aria-controls={slidersId}
                onClick={() => setSlidersOpen((open) => !open)}
              />
              <Button
                variant="secondary"
                size="sm"
                label="Remote only"
                icon={pressedMark(remoteOnly)}
                aria-pressed={remoteOnly}
                onClick={() => onStateChange({ remoteOnly: !remoteOnly })}
              />
              <Button
                variant="secondary"
                size="sm"
                label="Exclude red flags"
                icon={pressedMark(hideFlagged)}
                aria-pressed={hideFlagged}
                onClick={() => onStateChange({ hideFlagged: !hideFlagged })}
              />
              {shifted && <Button variant="ghost" size="sm" label="Reset weights" onClick={() => onStateChange({ weights: { ...initialWeights } })} />}
            </HStack>
          </HStack>
          <div id={slidersId} className="native-sliders">
            {WEIGHT_FIELDS.map(({ key, label }) => (
              <Slider
                key={key}
                label={label}
                min={0}
                max={100}
                step={5}
                value={weights[key]}
                valueDisplay="text"
                formatValue={percent}
                onChange={(value: number) => setWeight(key, value)}
              />
            ))}
          </div>
        </div>
      )}

      {ranked.length === 0 && goneJobIds.length === 0 && (
        <NativeEmpty>No jobs match the active filters. Turn off a filter to see all compared roles.</NativeEmpty>
      )}
      {(ranked.length > 0 || goneJobIds.length > 0) && (
        <ol className="native-matrix__list">
          {ranked.map((row, idx) => {
            const pay = payLabel(row.review);
            const baseFit = fitLabel(row.review?.fitScore ?? null);
            const currentState = shortlistStateFor(row.jobId);
            const isShortlisted = currentState === "shortlisted";
            const review = own(gathered.reviews, row.jobId);
            const reqs = review?.requirements ?? [];
            const shortlistLabel = isShortlisted ? "Shortlisted" : "Shortlist";
            const laterLabel = currentState === "later" ? "Saved for later" : "Later";
            return (
              <li key={row.jobId} className="native-job-row" data-job-id={row.jobId}>
                <HStack gap={3} wrap="wrap" justify="between" align="start">
                  <HStack gap={3} align="start" className="native-job-row__id">
                    <span className="native-logo" data-logo={logoIndex(row.job.company)} aria-hidden="true">
                      {companyMonogram(row.job.company)}
                    </span>
                    <VStack gap={1} className="native-plain-text">
                      <HStack gap={2} wrap="wrap" vAlign="center">
                        <Badge variant={idx === 0 ? "highlight" : "neutral"} label={`#${idx + 1}`} data-rank={idx + 1} />
                        <JobLink url={row.job.url}>{row.job.title}</JobLink>
                        {row.job.closed && <Badge variant="warning" label={POSTING_CLOSED} />}
                      </HStack>
                      <HStack gap={3} wrap="wrap">
                        <Text type="supporting" color="secondary">{row.job.company}</Text>
                        {row.job.location && <Text type="supporting" color="secondary">{row.job.location}</Text>}
                        {review?.workArrangement &&
                          review.workArrangement.trim().toLowerCase() !== (row.job.location ?? "").trim().toLowerCase() && (
                            <Text type="supporting" color="secondary">{review.workArrangement}</Text>
                          )}
                        <Text type="supporting" color="secondary">{ageLabel(row.job.ageDays)}</Text>
                        {row.totalReqs > 0 && <Text type="supporting" color="secondary">{`${row.metCount}/${row.totalReqs} requirements`}</Text>}
                      </HStack>
                    </VStack>
                  </HStack>
                  <VStack gap={0.5} align="end" className="native-job-row__right">
                    <Text weight="bold" hasTabularNumbers>{`${row.compositeScore} score`}</Text>
                    {baseFit && (
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        {`Base ${baseFit}`}
                      </Text>
                    )}
                  </VStack>
                </HStack>

                {(pay || row.salaryBand) && (
                  <VStack gap={1}>
                    <HStack gap={2} wrap="wrap" justify="between">
                      <Text type="supporting" color="secondary">
                        {section.payFloor ? `Compensation vs $${Math.round(section.payFloor / 1000)}k floor` : "Listed compensation"}
                      </Text>
                      <Text type="supporting" weight="semibold" hasTabularNumbers>
                        {pay ?? "Not listed"}
                      </Text>
                    </HStack>
                    {row.salaryBand && (
                      <div className="native-pay-band__track" aria-hidden="true">
                        {row.salaryBand.floorPct !== null && (
                          <span className="native-pay-band__floor" data-ui-contract-geometry="data-viz" style={{ left: `${row.salaryBand.floorPct}%` }} />
                        )}
                        <span
                          className="native-pay-band__fill"
                          data-ui-contract-geometry="data-viz"
                          style={{ left: `${row.salaryBand.startPct}%`, width: `${row.salaryBand.widthPct}%`, background: CHART_COLOR.stage }}
                        />
                      </div>
                    )}
                  </VStack>
                )}

                {reqs.length > 0 && (
                  <VStack gap={1}>
                    <Text type="label" color="secondary" className="native-job-row__label" aria-hidden="true">
                      Requirements
                    </Text>
                    <ul className="native-pills" aria-label={`Requirements for ${row.job.title}`}>
                      {reqs.slice(0, 5).map((q, k) => (
                        <li key={k}>
                          <Badge variant={q.met ? "success" : "warning"} icon={<Icon icon={q.met ? Check : TriangleAlert} size="sm" />} label={q.text} />
                        </li>
                      ))}
                    </ul>
                  </VStack>
                )}

                {review && review.redFlags.length > 0 && (
                  <VStack gap={1}>
                    <Text type="label" color="secondary" className="native-job-row__label" aria-hidden="true">
                      Red flags
                    </Text>
                    <HStack as="p" gap={2} vAlign="center" className="native-flags">
                      <Icon icon={TriangleAlert} size="sm" color="inherit" />
                      <Text type="supporting" color="inherit">{review.redFlags.join(" · ")}</Text>
                    </HStack>
                  </VStack>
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
                  <HStack gap={2} wrap="wrap" vAlign="center" role="group" aria-label={`Actions for ${row.job.title}`}>
                    <Button
                      variant="secondary"
                      size="sm"
                      label={shortlistLabel}
                      icon={<Icon icon={Star} size="sm" />}
                      aria-pressed={isShortlisted}
                      onClick={() => handleShortlist(row.jobId, "shortlisted")}
                    >
                      <StableLabel shown={shortlistLabel} all={["Shortlist", "Shortlisted"]} />
                    </Button>
                    <Button variant="secondary" size="sm" label={laterLabel} onClick={() => handleShortlist(row.jobId, "later")}>
                      <StableLabel shown={laterLabel} all={["Later", "Saved for later"]} />
                    </Button>
                    <Button variant="ghost" size="sm" label="Skip" onClick={() => setPickingSkipFor(row.jobId)} />
                    {!row.job.closed && (
                      <Button variant="secondary" size="sm" label="Prepare application" onClick={() => onIntent({ name: "application.prepare", jobId: row.jobId })} />
                    )}
                  </HStack>
                )}
              </li>
            );
          })}
          {goneJobIds.map((jobId) => (
            <li key={jobId} className="native-job-row" data-job-id={jobId}>
              <NativeEmpty>{POSTING_GONE}</NativeEmpty>
            </li>
          ))}
        </ol>
      )}

      {section.verdict && <NativeVerdict>{section.verdict}</NativeVerdict>}

      {shifted && !memoPromptDismissed && onSteer && (
        <div className="native-soft-panel" role="status">
          <Text as="p" type="supporting">
            You adjusted your priority weights. Ask the assistant to propose saving these priorities to your Search Memo?
          </Text>
          <HStack gap={2} wrap="wrap">
            <Button
              variant="secondary"
              size="sm"
              label="Ask agent to save priorities"
              onClick={() => {
                setMemoPromptDismissed(true);
                onSteer(
                  `Update what I'm looking for to reflect these priorities: fit ${weights.fit}%, remote ${weights.remote}%, compensation ${weights.pay}%, requirements ${weights.requirements}%.`,
                );
              }}
            />
            <Button variant="ghost" size="sm" label="Keep temporary" onClick={() => setMemoPromptDismissed(true)} />
          </HStack>
        </div>
      )}
    </NativeSection>
  );
}
