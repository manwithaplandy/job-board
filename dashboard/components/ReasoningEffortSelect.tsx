"use client";

import { Selector } from "@astryxdesign/core/Selector";
import { useSectionValue } from "@/components/profile/SectionFormShell";

// Tier-aware selector for the per-task reasoning-effort setting (Profile).
// "" = Off (the default; stored as NULL). Medium/High render disabled with a
// "(Pro)" suffix on non-Pro plans — the save action re-validates server-side
// (validateReasoningEffort), so the disabled options are UX, not the gate.
const LEVELS: { value: "" | "low" | "medium" | "high"; label: string; pro: boolean }[] = [
  { value: "", label: "Off (default)", pro: false },
  { value: "low", label: "Low", pro: false },
  { value: "medium", label: "Medium", pro: true },
  { value: "high", label: "High", pro: true },
];

export function ReasoningEffortSelect({
  label, name, defaultValue, isPro,
}: {
  label: string;
  name: string;
  defaultValue: string | null;
  isPro: boolean;
}) {
  // A SELECTED option that is disabled is NOT submitted by browsers (WHATWG
  // form entry-list algorithm), so a downgraded Pro→Standard user with a stored
  // "medium"/"high" would submit no reasoning_effort field on save → NULL (Off),
  // silently resetting their setting. Render the clamped value the call-time
  // clamp (resolveReasoningEffort) already applies at generation time, so the
  // form round-trips what generation actually uses.
  const stored = defaultValue ?? "";
  const clamp = (value: string) => (!isPro && (value === "medium" || value === "high") ? "low" : value);
  const [value, setValue] = useSectionValue(clamp(stored), (saved) => clamp(saved[0] ?? ""), name);
  return (
    <Selector
      id={`reasoning-effort-${name}`}
      htmlName={name}
      label={label}
      description={isPro
        ? "How hard the model thinks before writing. Off is cheapest and fastest."
        : "Off or Low on Standard — Medium and High need Pro."}
      options={LEVELS.map((level) => ({
        value: level.value,
        label: level.label + (level.pro && !isPro ? " (Pro)" : ""),
        disabled: level.pro && !isPro,
      }))}
      value={value}
      onChange={(next) => setValue(next ?? "")}
    />
  );
}
