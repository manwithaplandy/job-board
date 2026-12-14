"use client";

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack } from "@astryxdesign/core/HStack";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { launchClassificationJob } from "@/app/actions/classification";
import {
  CLASSIFICATION_MODELS,
  FALLBACK_PRICING,
  SERP_QUERY_COST_USD,
  EST_SERP_EXTRA_INPUT_TOKENS,
  estimateClassificationCost,
} from "@/lib/classificationEstimate";
import type { ORModel } from "@/lib/openrouter";
import type { ClassificationSelectionMode } from "@/lib/classificationJobCodec";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { useNumberField, type NumberRule } from "./useNumberField";
import { NumberSlot } from "./NumberSlot";
import "./admin-layout.css";

// Admin launcher for a global company-classification run (rendered inside the
// isAdmin-gated /admin/classification page; launchClassificationJob re-gates
// independently). The ROM estimate is recomputed on every input change from the
// SAME pure module the server action stamps est_cost with (classificationEstimate),
// over the SAME count basis — min(cap, live target count for the mode) — so the number
// the operator sees matches the row that gets inserted. The client uses the counts
// passed down at page render; the action re-counts targets at launch, so the two can
// differ only if the corpus's target count shifts between page render and Launch.
// Pricing is resolved client-side from the passed-down catalog (live prompt/completion
// per-token) with the 2026-07-21 FALLBACK_PRICING table as the backstop.

const usd = (n: number): string => `$${n.toFixed(2)}`;

/** Live catalog per-token pricing → fallback table → null (estimate unavailable). */
function resolvePricing(
  model: string,
  models: ORModel[],
): { prompt: number; completion: number } | null {
  const live = models.find((m) => m.id === model);
  if (live) {
    const prompt = parseFloat(live.pricing.prompt);
    const completion = parseFloat(live.pricing.completion);
    if (Number.isFinite(prompt) && Number.isFinite(completion)) {
      return { prompt, completion };
    }
  }
  return FALLBACK_PRICING[model] ?? null;
}

type TargetCounts = { unclassified: number; unknownRepass: number; all: number };

const MODE_ITEMS = (counts: TargetCounts) => [
  { label: `Unclassified (${counts.unclassified.toLocaleString()})`, value: "unclassified" },
  { label: `Re-pass unknown (${counts.unknownRepass.toLocaleString()})`, value: "unknown_repass" },
  { label: `Everything (${counts.all.toLocaleString()})`, value: "all" },
] satisfies { label: string; value: ClassificationSelectionMode }[];

/**
 * A radio group takes all four arrow keys (the WAI-ARIA pattern; a native group does): the control handles Left and
 * Right itself, so Up and Down are handled here, on the control's own wrapper, as the same moves: focus goes to the
 * next (or previous, wrapping) radio and the radio is chosen, exactly as Right (or Left) does.
 */
function moveByUpDown(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([aria-disabled="true"])')];
  const here = radios.indexOf(document.activeElement as HTMLElement);
  if (here < 0) return;
  event.preventDefault();
  const next = radios[(here + (event.key === "ArrowDown" ? 1 : -1) + radios.length) % radios.length];
  next.focus();
  if (next.getAttribute("aria-checked") !== "true") next.click();
}

const CAP_RULE: NumberRule = { min: 1, max: 50000, integer: true };

const LAUNCH = "Launch classification";
const LAUNCHING = "Launching…";
const LAUNCH_FAILED = "Couldn't launch the classification run.";
const UNPRICED = "Estimate unavailable for this model";

type LaunchInput = { model: string; cap: number; mode: ClassificationSelectionMode; useSerp: boolean };
type LaunchResult = { ok: boolean; error?: string };

/** Live target count for the selected mode — the ceiling a run can actually reach. */
const targetCountFor = (mode: ClassificationSelectionMode, counts: TargetCounts): number =>
  mode === "unclassified"
    ? counts.unclassified
    : mode === "unknown_repass"
      ? counts.unknownRepass
      : counts.all;

export function ClassificationLauncher({
  models,
  counts,
  launchAction = launchClassificationJob,
}: {
  models: ORModel[];
  counts: TargetCounts;
  /** The launch, replaceable so the harness and tests never reach a real backend. */
  launchAction?: (input: LaunchInput) => Promise<LaunchResult>;
}) {
  const router = useRouter();
  const [model, setModel] = useState<string>(CLASSIFICATION_MODELS[0]);
  const [mode, setMode] = useState<ClassificationSelectionMode>("unclassified");
  const [useSerp, setUseSerp] = useState(false);
  const cap = useNumberField(500, CAP_RULE);
  const [launched, setLaunched] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef(false);

  const pricing = useMemo(() => resolvePricing(model, models), [model, models]);
  const targetCount = targetCountFor(mode, counts);
  // The run stops when it runs out of targets, so cost tracks the realistic ceiling,
  // not the raw cap the operator typed.
  const effectiveCount = Math.min(cap.draftValue ?? 0, targetCount);

  const estimate = estimateClassificationCost({ count: effectiveCount, useSerp, pricing });
  const amount = estimate == null ? UNPRICED : usd(estimate);
  // Per-COMPANY SERP delta (extra prompt tokens + the Serper.dev query fee). It's a
  // fraction of a cent, so the checkbox label renders it scaled to a per-1,000-company
  // figure — at usd()'s cent precision a per-company value would round to $0.00 and
  // read as "free". The query fee is model-independent, so a delta is shown even when
  // per-token pricing is unavailable.
  const serpDeltaPerCompany =
    (pricing ? EST_SERP_EXTRA_INPUT_TOKENS * pricing.prompt : 0) + SERP_QUERY_COST_USD;

  const launch = async () => {
    if (inFlight.current) return;
    setLaunched(false);
    // Empty, not a number, a fraction or out of range: nothing is launched, the field says what is allowed.
    const count = cap.read();
    if (count === null) return;
    inFlight.current = true;
    setPending(true);
    setFailed(null);
    try {
      const res = await launchAction({ model, cap: count, mode, useSerp });
      if (!res.ok) {
        // A failure is shown once, beside the Launch button (the old page's toast is not raised as well: two
        // stacked toasts covered the Runs table on a phone).
        setFailed(res.error ?? LAUNCH_FAILED);
        return;
      }
      setLaunched(true);
      router.refresh(); // re-seed the jobs panel below with the new pending row
    } catch {
      setFailed(LAUNCH_FAILED);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <VStack gap={4} className="admin-form">
      <div className="admin-fields">
        <Selector label="Model" options={CLASSIFICATION_MODELS.map((m) => ({ value: m, label: m }))} value={model} onChange={(next) => setModel(next ?? CLASSIFICATION_MODELS[0])} />
        <NumberSlot rule={CAP_RULE}><NumberInput label="Company cap" {...cap.inputProps} /></NumberSlot>
      </div>

      <VStack gap={1} className="admin-segments-box" onKeyDown={moveByUpDown}>
        <Text type="label" color="secondary">Selection</Text>
        <SegmentedControl label="Companies to classify" className="admin-segments" value={mode} onChange={(v) => setMode(v as ClassificationSelectionMode)}>
          {MODE_ITEMS(counts).map((item) => (
            <SegmentedControlItem key={item.value} value={item.value} label={item.label} />
          ))}
        </SegmentedControl>
      </VStack>

      <CheckboxInput
        label={`Ground with a web search first (adds ~${usd(serpDeltaPerCompany * 1000)} per 1,000 companies)`}
        value={useSerp}
        onChange={setUseSerp}
      />

      <HStack gap={2} align="center" wrap="wrap" className="admin-estimate" data-unpriced={pricing === null || undefined}>
        <Text color="secondary">Estimated cost</Text>
        <Text weight="semibold" data-testid="classification-estimate">
          {/* With no price, an empty or refused cap still means zero work. Keep
              the room for the longer message while showing that zero cost. */}
          {pricing === null ? <StableLabel shown={amount} all={[UNPRICED]} /> : amount}
        </Text>
        <Text color="secondary" className="admin-estimate__count">for {effectiveCount.toLocaleString()} companies</Text>
      </HStack>

      <VStack gap={2} align="start">
        <Button variant="primary" label={pending ? LAUNCHING : LAUNCH} onClick={launch} isLoading={pending}>
          <StableLabel shown={pending ? LAUNCHING : LAUNCH} all={[LAUNCH, LAUNCHING]} />
        </Button>
        <Announce>{pending ? "Launching classification run" : launched ? "Classification run launched." : ""}</Announce>
        {failed && <InlineAlert>{failed}</InlineAlert>}
      </VStack>
    </VStack>
  );
}
