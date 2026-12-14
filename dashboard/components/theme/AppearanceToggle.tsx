"use client";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { parseThemeChoice, type ThemeChoice } from "@/lib/theme";
import { useThemeChoice } from "./ThemeProvider";

const OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function AppearanceToggle() {
  const { choice, setChoice } = useThemeChoice();

  return (
    <SegmentedControl label="Theme" value={choice} onChange={(value) => setChoice(parseThemeChoice(value))}>
      {OPTIONS.map((option) => <SegmentedControlItem key={option.value} value={option.value} label={option.label} />)}
    </SegmentedControl>
  );
}
