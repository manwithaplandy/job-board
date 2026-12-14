"use client";

import { useState } from "react";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack } from "@astryxdesign/core/HStack";
import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { PAY_CEIL, PAY_FLOOR, PAY_STEP, fmtPayRange } from "@/lib/rolefit/filter";
import { RangeSlider } from "@/components/ui/RangeSlider";

// Snap an arbitrary $k value onto the slider grid and clamp it to the reachable range.
function snap(n: number): number {
  return Math.min(PAY_CEIL, Math.max(PAY_FLOOR, Math.round(n / PAY_STEP) * PAY_STEP));
}

// Parse a typed pay value into $k. Accepts "120", "120k", "$120k", "120000".
// Empty / "+" / "any" → null (meaningful for the max field: unbounded).
function parsePayInput(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/[$,\s]/g, "");
  if (s === "" || s === "+" || s === "any") return null;
  const hasK = s.endsWith("k");
  const value = parseFloat(hasK ? s.slice(0, -1) : s);
  if (!Number.isFinite(value)) return null;
  const k = hasK ? value : value >= 1000 ? value / 1000 : value;
  return snap(k);
}

const fmtMinField = (v: number) => (v > 0 ? `$${v}k` : "");
const fmtMaxField = (v: number | null) => (v == null ? "" : `$${v}k`);
// What a thumb announces: the floor is "No minimum", the ceiling the unbounded "No maximum".
const fmtThumb = (v: number) => (v <= PAY_FLOOR ? "No minimum" : v >= PAY_CEIL ? "No maximum" : `$${v}k`);

// The range slider's two thumbs keep the names the two native ranges had ("Minimum pay",
// "Maximum pay"); Astryx names a range's thumbs from its own catalogue, overridden here.
const THUMB_NAMES = { en: { "@astryx.slider.minimumThumb": "Minimum pay", "@astryx.slider.maximumThumb": "Maximum pay" } };

export interface PayRangeSliderProps {
  min: number;
  max: number | null;
  includeUndisclosed: boolean;
  onChange: (min: number, max: number | null) => void;
  onToggleUndisclosed: (next: boolean) => void;
}

/**
 * The Pay filter's body: an Astryx range Slider ($0k to $400k in $10k steps; the ceiling
 * means "no maximum"), two text fields for exact entry (committed on Enter or blur), and the
 * undisclosed-pay checkbox. The thumbs move by arrow keys, Page Up/Down and Home/End.
 */
export function PayRangeSlider({ min, max, includeUndisclosed, onChange, onToggleUndisclosed }: PayRangeSliderProps) {
  const maxPos = max ?? PAY_CEIL;

  // Editable text mirrors of the fields. Resynced from the committed props when they change
  // (slider drag, Clear filters) via the prev-prop render pattern — NOT an effect, which would
  // trip the cascading-render lint. While the user types, the prop is unchanged, so the mirror
  // is left alone; on commit/drag the prop changes and the mirror reformats.
  const [minText, setMinText] = useState(() => fmtMinField(min));
  const [maxText, setMaxText] = useState(() => fmtMaxField(max));
  const [prevMin, setPrevMin] = useState(min);
  const [prevMax, setPrevMax] = useState<number | null>(max);
  if (min !== prevMin) { setPrevMin(min); setMinText(fmtMinField(min)); }
  if (max !== prevMax) { setPrevMax(max); setMaxText(fmtMaxField(max)); }

  const emit = (lo: number, hiPos: number) => onChange(lo, hiPos >= PAY_CEIL ? null : hiPos);
  const onRange = ([lo, hi]: [number, number]) => {
    // A moved thumb never crosses the other one (Astryx holds them apart); report only a change.
    if (lo !== min) emit(Math.min(lo, maxPos), maxPos);
    else if (hi !== maxPos) emit(min, Math.max(hi, min));
  };

  const commitMinText = () => {
    const parsed = parsePayInput(minText);
    emit(Math.min(parsed ?? PAY_FLOOR, maxPos), maxPos);
  };
  const commitMaxText = () => {
    const parsed = parsePayInput(maxText);
    emit(min, parsed == null ? PAY_CEIL : Math.max(parsed, min));
  };

  const summary = fmtPayRange(min, max) ?? "Any pay";

  return (
    <VStack gap={3}>
      <Text weight="semibold" aria-live="polite">{summary}</Text>
      <InternationalizationProvider locale="en" overrides={THUMB_NAMES}>
        <RangeSlider
          label="Pay range"
          isLabelHidden
          value={[min, maxPos]}
          onChange={onRange}
          min={PAY_FLOOR}
          max={PAY_CEIL}
          step={PAY_STEP}
          formatValue={fmtThumb}
          valueDisplay="none"
        />
      </InternationalizationProvider>
      <HStack gap={2} vAlign="center">
        <TextInput
          label="Minimum pay, in thousands"
          isLabelHidden
          inputMode="numeric"
          placeholder="$0"
          value={minText}
          onChange={setMinText}
          onBlur={commitMinText}
          onEnter={commitMinText}
        />
        <Text color="secondary" aria-hidden="true">–</Text>
        <TextInput
          label="Maximum pay, in thousands"
          isLabelHidden
          inputMode="numeric"
          placeholder="+"
          value={maxText}
          onChange={setMaxText}
          onBlur={commitMaxText}
          onEnter={commitMaxText}
        />
      </HStack>
      <CheckboxInput
        label="Include jobs without listed pay"
        value={includeUndisclosed}
        onChange={(checked) => onToggleUndisclosed(checked)}
      />
    </VStack>
  );
}
