import type { Plan } from "@/lib/entitlements";

// A rejected money gate (lib/usage.ts, the monthly generation allowances). A rejection
// carries a machine-readable `code` (and the plan, once known) alongside the human error
// string, so a caller keys off structured fields rather than the display string.
// Kept in its own pure module (no serviceSql import) so tests that mock @/lib/usage can
// still import the type's module.
export type AllowanceGateRejection =
  | { ok: false; status: 402; code: "subscription_required"; error: string }
  // `kind` is the generation allowance that ran out.
  | { ok: false; status: 429; code: "allowance_exhausted"; plan: Plan; error: string; kind?: "resume" | "cover" };
