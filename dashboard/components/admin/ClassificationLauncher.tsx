"use client";

import { useMemo, useRef, useState } from "react";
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
import { useAppToast } from "@/components/ui/useAppToast";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { useMirroredState } from "./useMirroredState";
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

const LAUNCH = "Launch classification";
const LAUNCHING = "Launching…";
const LAUNCH_FAILED = "Couldn't launch the classification run.";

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
  const toast = useAppToast();
  const [model, setModel] = useState<string>(CLASSIFICATION_MODELS[0]);
  const [mode, setMode] = useState<ClassificationSelectionMode>("unclassified");
  const [useSerp, setUseSerp] = useState(false);
  const [cap, setCap, capRef] = useMirroredState<number | null>(500);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef(false);

  const pricing = useMemo(() => resolvePricing(model, models), [model, models]);
  const targetCount = targetCountFor(mode, counts);
  // The run stops when it runs out of targets, so cost tracks the realistic ceiling,
  // not the raw cap the operator typed.
  const effectiveCount = cap !== null && Number.isFinite(cap) && cap > 0 ? Math.min(cap, targetCount) : 0;

  const estimate = estimateClassificationCost({ count: effectiveCount, useSerp, pricing });
  // Per-COMPANY SERP delta (extra prompt tokens + the Serper.dev query fee). It's a
  // fraction of a cent, so the checkbox label renders it scaled to a per-1,000-company
  // figure — at usd()'s cent precision a per-company value would round to $0.00 and
  // read as "free". The query fee is model-independent, so a delta is shown even when
  // per-token pricing is unavailable.
  const serpDeltaPerCompany =
    (pricing ? EST_SERP_EXTRA_INPUT_TOKENS * pricing.prompt : 0) + SERP_QUERY_COST_USD;

  const launch = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailed(null);
    try {
      // An emptied cap (null) is refused by the action as NaN, never launched as 0.
      const res = await launchAction({ model, cap: capRef.current ?? Number.NaN, mode, useSerp });
      if (!res.ok) {
        const text = res.error ?? LAUNCH_FAILED;
        setFailed(text);
        toast.error(text);
        return;
      }
      router.refresh(); // re-seed the jobs panel below with the new pending row
    } catch {
      setFailed(LAUNCH_FAILED);
      toast.error(LAUNCH_FAILED);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <VStack gap={4}>
      <div className="admin-fields">
        <Selector label="Model" options={CLASSIFICATION_MODELS.map((m) => ({ value: m, label: m }))} value={model} onChange={(next) => setModel(next ?? CLASSIFICATION_MODELS[0])} />
        <NumberInput label="Company cap" isIntegerOnly min={1} max={50000} value={cap} onChange={setCap} />
      </div>

      <VStack gap={1}>
        <Text type="label" color="secondary">Selection</Text>
        <SegmentedControl label="Companies to classify" value={mode} onChange={(v) => setMode(v as ClassificationSelectionMode)}>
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

      <HStack gap={2} align="center" wrap="wrap">
        <Text color="secondary">Estimated cost</Text>
        <Text weight="semibold" data-testid="classification-estimate">
          {estimate == null ? "Estimate unavailable for this model" : usd(estimate)}
        </Text>
        <Text color="secondary">for {effectiveCount.toLocaleString()} companies</Text>
      </HStack>

      <VStack gap={2} align="start">
        <Button variant="primary" label={pending ? LAUNCHING : LAUNCH} onClick={launch} isLoading={pending}>
          <StableLabel shown={pending ? LAUNCHING : LAUNCH} all={[LAUNCH, LAUNCHING]} />
        </Button>
        <Announce>{pending ? "Launching classification run" : ""}</Announce>
        {failed && <InlineAlert>{failed}</InlineAlert>}
      </VStack>
    </VStack>
  );
}
