// The stored workspace document (spec 10 S6.1): tabs of typed elements that hold ids and metric
// definitions, never values. One schema reads a stored jsonb row and checks the edit tool's
// result. Client-importable: it reaches no database (the native schemas, the metric catalog,
// `canonicalJson` and `parseOrNull` are all pure).
import { z } from "zod";
import { canonicalJson } from "@/lib/agent/canonicalJson";
import {
  ApplicationWorkspaceSection,
  CalloutSection,
  FunnelDiagnosticSection,
  JobSpotlightSection,
  ProfileSummarySection,
  ReactiveSurfaceStateSchema,
  TradeoffMatrixSection,
} from "@/lib/agent/surfaces/native/schema";
import { SLUG_RE, VIEW_TITLE_MAX, WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { MetricSpecSchema } from "@/lib/workspaces/metrics/catalog";
import { parseOrNull } from "@/lib/zodParse";

export const NATIVE_ELEMENT_TYPES = [
  "TradeoffMatrix",
  "ApplicationWorkspace",
  "FunnelDiagnostic",
  "JobSpotlight",
  "ProfileSummary",
  "Callout",
] as const;

/**
 * Slugs that are refused although they match SLUG_RE. Tab and element ids are used as keys of plain
 * objects (per-tab reactive state on the client is a `Record<string, ...>`), and `constructor` reads
 * as `Object` there, which is truthy. It is the only `Object.prototype` name a slug can spell.
 */
export const RESERVED_SLUGS = ["constructor"] as const;
const reserved: ReadonlySet<string> = new Set(RESERVED_SLUGS);

/** A tab or element id. */
export const SlugSchema = z
  .string()
  .regex(SLUG_RE)
  .refine((s) => !reserved.has(s), { message: "this id is reserved; pick another" });

/** 1 to 40 characters, counted in code points (as `legacyTabLabel` counts), and not blank. */
export const LabelSchema = z
  .string()
  .refine((s) => s.trim().length > 0, { message: "must not be blank" })
  .refine((s) => Array.from(s).length <= WORKSPACE_LIMITS.labelMax, {
    message: `must be at most ${WORKSPACE_LIMITS.labelMax} characters`,
  });

const id = { id: SlugSchema };
// One title limit for both view kinds (see VIEW_TITLE_MAX): a legacy view's title comes from any
// variant, so it must never fail.
const viewTitle = z.string().trim().min(1).max(VIEW_TITLE_MAX);
const surfaceId = z.uuid();

/**
 * The placeholder `surfaceId` of a code view that has no row yet. The op reducer (Task 3.2) puts it
 * in a new code view so the payload passes this schema; storage (Task 3.4) replaces every
 * occurrence with the new row's id before saving and must refuse to store a payload that still
 * holds it (`hasPendingSurface`).
 */
export const PENDING_SURFACE_ID = "00000000-0000-4000-8000-000000000000";

// Built from the section schemas the model-facing grammar uses, so the two cannot drift. A stored
// FunnelDiagnostic holds metric definitions where the section holds indexes into a snapshot.
const StoredFunnelDiagnostic = FunnelDiagnosticSection.omit({
  stageMetricRef: true,
  trendMetricRef: true,
  responseRateMetricRef: true,
}).extend({
  stageMetric: MetricSpecSchema.optional(),
  trendMetric: MetricSpecSchema.optional(),
  responseRateMetric: MetricSpecSchema.optional(),
});
const StoredApplicationWorkspace = ApplicationWorkspaceSection.extend({ reviewFingerprint: z.string().min(1).max(200).optional() });

export const WorkspaceElementSchema = z.discriminatedUnion("type", [
  TradeoffMatrixSection.extend(id),
  StoredApplicationWorkspace.extend(id),
  StoredFunnelDiagnostic.extend(id),
  JobSpotlightSection.extend(id),
  ProfileSummarySection.extend(id),
  CalloutSection.extend(id),
  z.object({ ...id, type: z.literal("CodeView"), title: viewTitle, surfaceId }).strict(),
  z.object({ ...id, type: z.literal("LegacyView"), title: viewTitle, surfaceId }).strict(),
  z
    .object({
      ...id,
      type: z.literal("LiveDocument"),
      title: viewTitle,
      surfaceId,
      docRev: z.number().int().min(1),
      openCommentCount: z.number().int().min(0),
      updatedBy: z.enum(["agent", "user"]),
      docKind: z.enum(["resume", "cover_letter", "document"]).optional(),
    })
    .strict(),
]);
export type WorkspaceElement = z.infer<typeof WorkspaceElementSchema>;

export const WorkspaceTabSchema = z
  .object({
    ...id,
    label: LabelSchema,
    state: ReactiveSurfaceStateSchema.optional(),
    elements: z.array(WorkspaceElementSchema).min(1).max(WORKSPACE_LIMITS.elementsPerTab),
  })
  .strict();
export type WorkspaceTab = z.infer<typeof WorkspaceTabSchema>;

function hasDuplicate(values: readonly string[]): boolean {
  return new Set(values).size !== values.length;
}

export const WorkspacePayloadSchema = z
  .object({
    variant: z.literal(1),
    version: z.literal(3),
    rev: z.number().int().min(0),
    focusTabId: SlugSchema.nullable(),
    tabs: z.array(WorkspaceTabSchema).max(WORKSPACE_LIMITS.tabs),
  })
  .strict()
  .superRefine((payload, ctx) => {
    if (hasDuplicate(payload.tabs.map((t) => t.id))) {
      ctx.addIssue({ code: "custom", path: ["tabs"], message: "tab ids must be unique" });
    }
    const elements = payload.tabs.flatMap((t) => t.elements);
    if (hasDuplicate(elements.map((e) => e.id))) {
      ctx.addIssue({ code: "custom", path: ["tabs"], message: "element ids must be unique across the workspace" });
    }
    if (payload.focusTabId !== null && !payload.tabs.some((t) => t.id === payload.focusTabId)) {
      ctx.addIssue({ code: "custom", path: ["focusTabId"], message: "focusTabId must be null or a tab id" });
    }
    const definitions = new Set<string>();
    for (const e of elements) {
      if (e.type !== "FunnelDiagnostic") continue;
      for (const spec of [e.stageMetric, e.trendMetric, e.responseRateMetric]) {
        if (spec) definitions.add(JSON.stringify(canonicalJson(spec)));
      }
    }
    if (definitions.size > WORKSPACE_LIMITS.metricSpecs) {
      ctx.addIssue({
        code: "custom",
        path: ["tabs"],
        message: `at most ${WORKSPACE_LIMITS.metricSpecs} distinct metric definitions per workspace`,
      });
    }
  });
export type WorkspacePayload = z.infer<typeof WorkspacePayloadSchema>;

/** A total parser for a stored row: the workspace, or null (a version 2 payload, junk, a broken rule). */
export function parseWorkspacePayload(raw: unknown): WorkspacePayload | null {
  return parseOrNull(WorkspacePayloadSchema, raw);
}

/** True when any view element still holds the placeholder id: the payload is not storable yet. */
export function hasPendingSurface(payload: WorkspacePayload): boolean {
  return payload.tabs.some((t) =>
    t.elements.some((e) => (e.type === "CodeView" || e.type === "LegacyView" || e.type === "LiveDocument") && e.surfaceId === PENDING_SURFACE_ID),
  );
}
