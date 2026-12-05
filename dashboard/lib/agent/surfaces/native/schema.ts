// Reactive Native Surface grammar (spec 09 S4.1): high-craft domain composites backed by
// a client-side reactive state store and grounded strictly against GatheredData. Stored in
// agent_surfaces with variant = 1 and version = 2 (zero SQL migration; legacy v1 rows omit
// `version` and continue to parse through SurfacePayloadV1Schema).
import { z } from "zod";
import { JOB_ID_RE } from "@/lib/jobIdValidator";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUESTION_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const V1_TITLE_MAX = 80;
const jobId = z.string().regex(JOB_ID_RE).max(300);
const text = (max: number) =>
  z.string().min(1).max(max).refine((s) => s.trim().length > 0, { message: "must not be blank" });
const metricRef = z.number().int().min(0).max(49);

const IntakeQuestion = z
  .object({
    id: z.string().regex(QUESTION_ID_RE),
    label: text(120),
    kind: z.enum(["choice", "multi", "text", "locations"]),
    options: z
      .array(text(60))
      .min(2)
      .max(10)
      .refine((opts) => new Set(opts.map((o) => o.trim())).size === opts.length, { message: "options must be unique" })
      .optional(),
  })
  .strict()
  .refine((q) => (q.kind === "choice" || q.kind === "multi") === (q.options !== undefined), {
    message: "choice and multi questions need options; text and locations take none",
    path: ["options"],
  });

const IntakeQuestionsShape = {
  questions: z
    .array(IntakeQuestion)
    .min(1)
    .max(6)
    .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, { message: "question ids must be unique" }),
};

export const DISPLAY_MODES = ["inline", "canvas"] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];

export const PREP_TABS = ["resume", "evidence", "cover", "answers"] as const;
export type PrepTab = (typeof PREP_TABS)[number];

export const NATIVE_SECTIONS_MAX = 6;

const weightVal = z.number().int().min(0).max(100);

export const ReactiveWeightsSchema = z
  .object({
    fit: weightVal.optional(),
    remote: weightVal.optional(),
    pay: weightVal.optional(),
    requirements: weightVal.optional(),
  })
  .strict();
export type ReactiveWeights = z.infer<typeof ReactiveWeightsSchema>;

export const ReactiveSurfaceStateSchema = z
  .object({
    weights: ReactiveWeightsSchema.optional(),
    remoteOnly: z.boolean().optional(),
    hideFlagged: z.boolean().optional(),
    activeStage: z.string().min(1).max(40).optional(),
    activePrepTab: z.enum(PREP_TABS).optional(),
  })
  .strict();
export type ReactiveSurfaceState = z.infer<typeof ReactiveSurfaceStateSchema>;

export const TradeoffMatrixSection = z
  .object({
    type: z.literal("TradeoffMatrix"),
    jobIds: z
      .array(jobId)
      .min(2)
      .max(8)
      .refine((ids) => new Set(ids).size === ids.length, { message: "each job at most once" }),
    showWeightSliders: z.boolean().optional(),
    payFloor: z.number().int().min(0).max(2_000_000).optional(),
    verdict: text(400).optional(),
  })
  .strict();

export const ApplicationWorkspaceSection = z
  .object({
    type: z.literal("ApplicationWorkspace"),
    jobId,
    defaultTab: z.enum(PREP_TABS).optional(),
    highlights: z
      .array(z.object({ section: text(60), rationale: text(240) }).strict())
      .min(1)
      .max(6)
      .optional(),
    evidenceRows: z
      .array(z.object({ requirementIndex: z.number().int().min(0).max(99), evidence: text(300), gap: z.boolean() }).strict())
      .min(1)
      .max(20)
      .optional(),
  })
  .strict();

export const FunnelDiagnosticSection = z
  .object({
    type: z.literal("FunnelDiagnostic"),
    stageMetricRef: metricRef.optional(),
    trendMetricRef: metricRef.optional(),
    responseRateMetricRef: metricRef.optional(),
    takeaway: text(400).optional(),
  })
  .strict();

export const JobSpotlightSection = z
  .object({
    type: z.literal("JobSpotlight"),
    jobId,
    pitch: text(240).optional(),
    watchout: text(240).optional(),
  })
  .strict();

const MemoProposalSection = z
  .object({
    type: z.literal("MemoProposal"),
    proposalId: z.string().regex(UUID_RE),
  })
  .strict();

const IntakeFormSection = z
  .object({
    type: z.literal("IntakeForm"),
    ...IntakeQuestionsShape,
  })
  .strict();

export const ProfileSummarySection = z
  .object({
    type: z.literal("ProfileSummary"),
    note: text(200).optional(),
  })
  .strict();

export const CalloutSection = z
  .object({
    type: z.literal("Callout"),
    tone: z.enum(["info", "warning"]),
    text: text(400),
  })
  .strict();

export const ReactiveSectionSchema = z.discriminatedUnion("type", [
  TradeoffMatrixSection,
  ApplicationWorkspaceSection,
  FunnelDiagnosticSection,
  JobSpotlightSection,
  MemoProposalSection,
  IntakeFormSection,
  ProfileSummarySection,
  CalloutSection,
]);
export type ReactiveSection = z.infer<typeof ReactiveSectionSchema>;
export type ReactiveSectionType = ReactiveSection["type"];

export const REACTIVE_SECTION_TYPES: readonly ReactiveSectionType[] = ReactiveSectionSchema.options.map(
  (o) => o.shape.type.value,
);

const payloadShape = {
  variant: z.literal(1),
  version: z.literal(2),
  title: text(V1_TITLE_MAX).optional(),
  displayMode: z.enum(DISPLAY_MODES).optional(),
  state: ReactiveSurfaceStateSchema.optional(),
};

/** The storage schema: every section type, so rows written before the chat cards (IntakeForm, MemoProposal) still parse. */
export const ReactiveSurfacePayloadSchema = z
  .object({ ...payloadShape, sections: z.array(ReactiveSectionSchema).min(1).max(NATIVE_SECTIONS_MAX) })
  .strict();

/**
 * Questions and memo proposals are chat cards (ask_user, propose_memo_change), not views
 * (spec 10 S9.2). The sections the model may write for `present` leave out IntakeForm and
 * MemoProposal; the storage schema above keeps them for old rows.
 */
export const ModelReactiveSectionSchema = z.discriminatedUnion("type", [
  TradeoffMatrixSection,
  ApplicationWorkspaceSection,
  FunnelDiagnosticSection,
  JobSpotlightSection,
  ProfileSummarySection,
  CalloutSection,
]);
export const ModelReactiveSurfacePayloadSchema = z
  .object({ ...payloadShape, sections: z.array(ModelReactiveSectionSchema).min(1).max(NATIVE_SECTIONS_MAX) })
  .strict();
export type ReactiveSurfacePayload = z.infer<typeof ReactiveSurfacePayloadSchema>;

/**
 * Default placement for a Reactive Native surface (spec 09 S3.2, S4.2): explicit
 * displayMode wins; otherwise ApplicationWorkspace and wide TradeoffMatrix (4+ jobs) open
 * in Canvas, and compact surfaces stay inline.
 */
export function resolveDefaultDisplayMode(payload: ReactiveSurfacePayload): DisplayMode {
  if (payload.displayMode) return payload.displayMode;
  for (const s of payload.sections) {
    if (s.type === "ApplicationWorkspace") return "canvas";
    if (s.type === "TradeoffMatrix" && s.jobIds.length >= 4) return "canvas";
  }
  return "inline";
}
