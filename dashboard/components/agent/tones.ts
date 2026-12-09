// How the model's frozen enums (lib/agent/surfaces/v2/tree.ts TONES, BUTTON_VARIANTS, GAPS; the same words in the
// blocks, the native sections and the workspace elements) land on Astryx. The enums themselves are a frozen,
// model-facing contract: only this mapping may change.
//
// TONES map as the app's Badge does everywhere else (Task 3's mapping): neutral stays neutral, accent is the theme's
// soft-highlight variant, danger is error. BUTTON_VARIANTS map one to one. GAPS "1" to "4" are spacing steps 1 to 4
// (--spacing-1 to --spacing-4).
import type { BadgeVariant } from "@astryxdesign/core/Badge";
import type { Gap, Tone, TreeButtonVariant } from "@/lib/agent/surfaces/v2/tree";

export type AgentBadgeVariant = Extract<BadgeVariant, "neutral" | "highlight" | "success" | "warning" | "error">;

const BADGE_OF: Record<Tone, AgentBadgeVariant> = {
  neutral: "neutral",
  accent: "highlight",
  success: "success",
  warning: "warning",
  danger: "error",
};

/** The Astryx Badge variant for a tone the model (or a renderer) names. */
export function badgeVariant(tone: Tone): AgentBadgeVariant {
  return BADGE_OF[tone];
}

/** The Banner status for a callout's tone (Astryx Banner has no accent: an accent callout is info). */
export function bannerStatus(tone: Tone): "info" | "success" | "warning" | "error" {
  return tone === "danger" ? "error" : tone === "success" || tone === "warning" ? tone : "info";
}

/** BUTTON_VARIANTS one to one. */
export function buttonVariant(variant: TreeButtonVariant): "primary" | "secondary" | "ghost" {
  return variant;
}

const GAP_OF: Record<Gap, 1 | 2 | 3 | 4> = { "1": 1, "2": 2, "3": 3, "4": 4 };

/** GAPS "1" to "4" are Astryx spacing steps 1 to 4. */
export function gapStep(gap: Gap): 1 | 2 | 3 | 4 {
  return GAP_OF[gap];
}
