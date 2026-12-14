// The workspace op reducer (spec 10 S7.1, S7.4, S8.4): applies one `edit_workspace` call's ops,
// in order, to a copy of the workspace, and returns the next workspace or error lines the model
// can repair from. Pure: no database, no clock, no randomness. The tool (Task 3.6) wraps it and
// storage (Task 3.4) runs it under the conversation's lock.
//
// Imports: zod; the workspace schema, limits and `reviewFingerprint` (pure); the native section
// schemas (pure); `validateSurfaceV3`, `HostActionIntentSchema` and `V3_LIMITS` from the variant 3
// document module; `clamp` and `safeText` from `workspace/text.ts` (pure); the `edit_code` edits
// and row shape from `workspace/codeEdit.ts` (pure); the history's omitted marker (pure).
import { z } from "zod";
import type { GatheredData } from "@/lib/agent/gathered";
import { clamp, safeText } from "@/lib/agent/workspace/text";
import {
  ApplicationWorkspaceSection,
  CalloutSection,
  FunnelDiagnosticSection,
  JobSpotlightSection,
  ProfileSummarySection,
  ReactiveSurfaceStateSchema,
  TradeoffMatrixSection,
} from "@/lib/agent/surfaces/native/schema";
import { HostActionIntentSchema, V3_LIMITS, validateSurfaceV3, type SurfacePayloadV3 } from "@/lib/agent/surfaces/v3/document";
import { hasClosingTag } from "@/lib/agent/untrusted";
import { OMITTED_DOCUMENT } from "@/lib/agent/omittedMarker";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { applyCodeEdits, CodeEditSchema, type CodeRow } from "@/lib/agent/workspace/codeEdit";
import { reviewFingerprint } from "@/lib/agent/workspace/liveBindings";
import {
  PENDING_SURFACE_ID,
  SlugSchema,
  WorkspaceElementSchema,
  WorkspacePayloadSchema,
  type WorkspaceElement,
  type WorkspacePayload,
  type WorkspaceTab,
} from "@/lib/agent/workspace/schema";
import { JOB_ID_RE } from "@/lib/jobIdValidator";
import type { MetricSpec, ReviewFacts } from "@/lib/workspaces/types";

export const REMOVE_FROM_VIEW_MESSAGE = "A request sent from a view cannot remove workspace content.";
export const TABS_FULL_MESSAGE = `The workspace has ${WORKSPACE_LIMITS.tabs} tabs. Remove one in the same call to add another.`;
/** An `edit_code` op while the code view flag is off (spec S12). */
export const CODE_EDIT_OFF_MESSAGE = "code views are turned off; edit_code is not available";
/** The one line a call holding U+0000 anywhere gets (stage 4 review F3). It quotes none of the input. */
export const NUL_CHARACTER_LINE = "ops: the call holds a NUL character (U+0000), which cannot be stored. Remove it and send the call again.";
/**
 * The one line a call holding an unpaired surrogate anywhere gets (final review M1): jsonb refuses it as
 * it refuses U+0000. It quotes none of the input.
 */
export const NOT_WELL_FORMED_INPUT_LINE =
  "ops: the call holds text that is not well-formed (an unpaired surrogate), which cannot be stored. Remove it and send the call again.";
/** An `edit_code` op on a code view whose row cannot be mounted, or is not this conversation's (spec S7.2). */
export const CODE_VIEW_NOT_EDITABLE_MESSAGE = "This code view failed and cannot be edited. Replace it with a new one.";
/**
 * A code view document, new or edited, that is not well-formed UTF-16: jsonb refuses an unpaired
 * surrogate, so it is refused here with a line, before anything is stored, not by the database.
 */
export const NOT_WELL_FORMED_LINE = "html: is not well-formed text (an unpaired surrogate)";
/**
 * A code view document, new or edited, that holds the closing tag of the untrusted code_view block
 * (read_workspace frames the document in it): it could not be read back unchanged, so it is not stored.
 */
export const CLOSING_TAG_LINE = "html: the document contains the text </code_view, which is not allowed. Remove it.";
/**
 * A code view document, or an `edit_code` find or replace, that is exactly the marker stored history
 * holds in place of such text (final review M2): a model copying its own redacted call would store a
 * view that says only that.
 */
export const OMITTED_DOCUMENT_LINE = `is ${OMITTED_DOCUMENT}, the marker left where an earlier call's text was removed from history. Write the document, or call read_workspace.`;
/** The same for the rest of a code view's payload (a host action's text). Titles are made well-formed by safeText. */
export const NOT_WELL_FORMED_PAYLOAD_LINE = "hostActions: holds text that is not well-formed (an unpaired surrogate)";

const ERRORS_MAX = 20;
const ERROR_CHARS_MAX = 200;
/** Labels and titles are clamped to this many characters before the schema check. */
const TEXT_MAX = WORKSPACE_LIMITS.labelMax;
/** A bound on raw model text before it is clamped, so a huge string is refused, not copied around. */
const RAW_TEXT_MAX = 2000;

// ---------------------------------------------------------------------------
// The input
// ---------------------------------------------------------------------------

const id = { id: SlugSchema };
const jobId = z.string().regex(JOB_ID_RE).max(300);

/** A native element as the model writes it: the model-facing section (a funnel carries `*MetricRef` indexes) plus its id. */
export const NewNativeElementSchema = z.discriminatedUnion("type", [
  TradeoffMatrixSection.extend(id),
  ApplicationWorkspaceSection.extend(id),
  FunnelDiagnosticSection.extend(id),
  JobSpotlightSection.extend(id),
  ProfileSummarySection.extend(id),
  CalloutSection.extend(id),
]);

/** A new code view carrying its document. The model never writes a surfaceId. */
export const NewCodeViewSchema = z
  .object({
    ...id,
    type: z.literal("CodeView"),
    title: z.string().max(RAW_TEXT_MAX),
    html: z.string().min(1).max(V3_LIMITS.maxBytes),
    hostActions: z.array(HostActionIntentSchema).max(V3_LIMITS.maxHostActions).optional(),
  })
  .strict();

export const NewElementSchema = z.discriminatedUnion("type", [...NewNativeElementSchema.options, NewCodeViewSchema]);
export type NewElement = z.infer<typeof NewElementSchema>;

/** `edit_code` (S7.2): find-and-replace edits on a stored code view's document. */
const EditCodeOpSchema = z
  .object({
    op: z.literal("edit_code"),
    elementId: SlugSchema,
    edits: z.array(CodeEditSchema).min(1).max(WORKSPACE_LIMITS.codeEditsPerOp),
  })
  .strict();

/** Every op but `edit_code`, with `element` as the element an add takes. */
function opSchemasWith<E extends z.ZodType>(element: E) {
  const label = z.string().max(RAW_TEXT_MAX);
  const jobIds = z.array(jobId).min(1).max(8);
  return [
    z
      .object({
        op: z.literal("add_tab"),
        tabId: SlugSchema,
        label,
        elements: z.array(element).min(1).max(WORKSPACE_LIMITS.elementsPerTab),
        state: ReactiveSurfaceStateSchema.optional(),
        after: SlugSchema.optional(),
      })
      .strict(),
    z.object({ op: z.literal("rename_tab"), tabId: SlugSchema, label }).strict(),
    z.object({ op: z.literal("remove_tab"), tabId: SlugSchema }).strict(),
    z.object({ op: z.literal("set_tab_state"), tabId: SlugSchema, state: ReactiveSurfaceStateSchema }).strict(),
    z.object({ op: z.literal("add_element"), tabId: SlugSchema, element, after: SlugSchema.nullable().optional() }).strict(),
    z
      .object({
        op: z.literal("set_element"),
        elementId: SlugSchema,
        set: z.record(z.string(), z.unknown()).optional(),
        unset: z.array(z.string().max(RAW_TEXT_MAX)).max(20).optional(),
        addJobIds: jobIds.optional(),
        removeJobIds: jobIds.optional(),
      })
      .strict(),
    z
      .object({ op: z.literal("move_element"), elementId: SlugSchema, tabId: SlugSchema.optional(), after: SlugSchema.nullable().optional() })
      .strict(),
    z.object({ op: z.literal("remove_element"), elementId: SlugSchema }).strict(),
  ] as const;
}

function opsListSchema<O extends z.ZodType>(op: O) {
  return z
    .object({
      ops: z
        .array(op)
        .min(1, "at least one op")
        .max(WORKSPACE_LIMITS.opsPerCall, `at most ${WORKSPACE_LIMITS.opsPerCall} ops per call`),
    })
    .strict();
}

/** The `edit_workspace` input (S7.1, S7.2). The server always checks with this one. */
export const OpsInputSchema = opsListSchema(z.discriminatedUnion("op", [...opSchemasWith(NewElementSchema), EditCodeOpSchema]));
export type OpsInput = z.infer<typeof OpsInputSchema>;
export type Op = OpsInput["ops"][number];

/**
 * The JSON schema shown to the model. With `codeViews: false` the code view variant and `edit_code`
 * are left out of what the model sees; the server check (`OpsInputSchema`, then
 * `env.codeViewsEnabled`) is unchanged.
 */
export function opsInputJsonSchema(opts: { codeViews: boolean }) {
  const schema = opts.codeViews ? OpsInputSchema : opsListSchema(z.discriminatedUnion("op", opSchemasWith(NewNativeElementSchema)));
  const json = z.toJSONSchema(schema, { io: "input", target: "draft-7" });
  delete json.$schema;
  return json;
}

// ---------------------------------------------------------------------------
// The contract
// ---------------------------------------------------------------------------

/** The top-level fields `set_element` may set or unset, per type (S7.1). `id`, `type` and `surfaceId` are on none. */
export const SET_ALLOWLIST: Record<WorkspaceElement["type"], readonly string[]> = {
  TradeoffMatrix: ["jobIds", "showWeightSliders", "payFloor", "verdict"],
  ApplicationWorkspace: ["defaultTab", "highlights", "evidenceRows"],
  FunnelDiagnostic: ["stageMetricRef", "trendMetricRef", "responseRateMetricRef", "takeaway"],
  JobSpotlight: ["pitch", "watchout"],
  ProfileSummary: ["note"],
  Callout: ["tone", "text"],
  CodeView: ["title"],
  LegacyView: [],
  LiveDocument: [],
};

/** Allowlisted fields that may be set but never unset. */
const REQUIRED_FIELDS: Partial<Record<WorkspaceElement["type"], readonly string[]>> = {
  TradeoffMatrix: ["jobIds"],
  Callout: ["tone", "text"],
  CodeView: ["title"],
};

/** A funnel's model-facing ref field and the stored definition field it maps to. */
const METRIC_FIELDS = {
  stageMetricRef: "stageMetric",
  trendMetricRef: "trendMetric",
  responseRateMetricRef: "responseRateMetric",
} as const;
type MetricRefField = keyof typeof METRIC_FIELDS;
function isMetricRefField(field: string): field is MetricRefField {
  return Object.hasOwn(METRIC_FIELDS, field);
}

export interface OpsEnv {
  /** What this turn's tools read (`ctx.gathered`): every binding the call adds or changes must be in it. */
  turn: GatheredData;
  /** The turn was started from a view: it may not remove workspace content. */
  fromView: boolean;
  codeViewsEnabled: boolean;
  /**
   * The stored code view rows `edit_code` may start from, by row id: only rows of the conversation's
   * own user and thread. An element whose row is absent is not editable.
   */
  codeRows: Readonly<Record<string, CodeRow>>;
}

/**
 * A new code view to store as a variant 3 row. Its element in `next` holds `PENDING_SURFACE_ID`
 * as its surfaceId (the stored schema needs a uuid); storage replaces it with the new row's id.
 */
export interface PendingCodeView {
  elementId: string;
  payload: SurfacePayloadV3;
}

/**
 * An edited stored code view to store as a new variant 3 row superseding `fromSurfaceId`, with that
 * row's gathered data and fallback. Its element in `next` holds `PENDING_SURFACE_ID`, as a new one does.
 */
export interface PendingCodeEdit {
  elementId: string;
  fromSurfaceId: string;
  payload: SurfacePayloadV3;
}

/** What an accepted call changed, for receipts. Ids are of tabs and elements that exist in `next`. */
export interface ChangeSet {
  addedTabIds: string[];
  /** Tabs that existed before the call and were renamed, restated or had elements added, changed, moved or removed. */
  changedTabIds: string[];
  /** Labels of tabs the call removed (a tab added and removed in the same call is not listed). */
  removedTabLabels: string[];
  /** Elements added, changed or moved. */
  elementIds: string[];
}

export type ApplyResult =
  | { ok: true; next: Omit<WorkspacePayload, "rev">; codeViews: PendingCodeView[]; codeEdits: PendingCodeEdit[]; changes: ChangeSet }
  | { ok: false; errors: string[] };

// ---------------------------------------------------------------------------
// Safe text
// ---------------------------------------------------------------------------

/** One error line: flat, capped. Every caller builds it from fixed text, slugs, numbers and clamped ids. */
function line(s: string): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length <= ERROR_CHARS_MAX ? flat : `${flat.slice(0, ERROR_CHARS_MAX - 1)}…`;
}

/** A field name the model wrote, safe to name in an error, or null. */
const FIELD_RE = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
function safeField(field: string): string | null {
  return FIELD_RE.test(field) ? field : null;
}

/** A job id (already matched against JOB_ID_RE) for an error line. */
function shownJob(jobIdText: string): string {
  return clamp(jobIdText, 80);
}

const PATH_SEGMENT_RE = /^[A-Za-z0-9_-]{1,40}$/;
function issuePath(path: readonly PropertyKey[]): string {
  return path.map((p) => (typeof p === "number" ? String(p) : typeof p === "string" && PATH_SEGMENT_RE.test(p) ? p : "?")).join(".");
}

/** A zod issue's message, without echoing model-written keys. */
function issueMessage(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") {
    const keys = issue.keys.filter((k) => safeField(k) !== null);
    return keys.length > 0 && keys.length === issue.keys.length ? `unknown field ${keys.join(", ")}` : "unknown field";
  }
  return clamp(issue.message, 120);
}

// ---------------------------------------------------------------------------
// The reducer
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Applies `raw` (model output: `{ ops }`) to `base` (null: no workspace yet). All or nothing: on any
 * error the result is `ok: false` with at most 20 lines and `base` is never modified.
 */
export function applyOps(base: Omit<WorkspacePayload, "rev"> | null, raw: unknown, env: OpsEnv): ApplyResult {
  if (!isRecord(raw)) return { ok: false, errors: ["ops: expected an object with an ops list"] };
  const unstorable = unstorableText(raw);
  if (unstorable !== null) return { ok: false, errors: [unstorable === "nul" ? NUL_CHARACTER_LINE : NOT_WELL_FORMED_INPUT_LINE] };
  const protoKeys: string[] = [];
  findProtoKeys(raw, [], protoKeys, 0);
  if (protoKeys.length > 0) return { ok: false, errors: protoKeys.slice(0, ERRORS_MAX) };
  const parsed = OpsInputSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.slice(0, ERRORS_MAX).map((i) => line(`${issuePath(i.path) || "ops"}: ${issueMessage(i)}`)),
    };
  }
  return new Reducer(base, env).run(parsed.data.ops);
}

/** What jsonb refuses in a string: U+0000 ("nul") or an unpaired surrogate ("surrogate"); null for neither. */
function unstorableString(s: string): "nul" | "surrogate" | null {
  if (s.includes("\u0000")) return "nul";
  return s.isWellFormed() ? null : "surrogate";
}

/**
 * The first string value or key in `value`, at any depth, that jsonb would refuse: one holding U+0000
 * or one that is not well-formed UTF-16 (an unpaired surrogate). A call holding one would fail its
 * transaction instead of returning the invalid response the model needs (stage 4 review F3, final
 * review M1, spec S7.4). A NUL anywhere is reported before a surrogate. Iterative, so no depth can
 * overflow the stack.
 */
function unstorableText(value: unknown): "nul" | "surrogate" | null {
  let found: "nul" | "surrogate" | null = null;
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    const strings = typeof v === "string" ? [v] : isRecord(v) ? Object.keys(v) : [];
    for (const s of strings) {
      const problem = unstorableString(s);
      if (problem === "nul") return "nul";
      found ??= problem;
    }
    if (Array.isArray(v)) stack.push(...v);
    else if (isRecord(v)) stack.push(...Object.values(v));
  }
  return found;
}

/**
 * Zod drops an own `__proto__` key without an issue, so a `set: { "__proto__": ... }` would read as an
 * empty set. Found here first, so the model is told plainly.
 */
function findProtoKeys(value: unknown, path: Array<string | number>, out: string[], depth: number): void {
  if (depth > 12 || out.length >= ERRORS_MAX) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => findProtoKeys(v, [...path, i], out, depth + 1));
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      if (key === "__proto__") out.push(line(`${issuePath(path) || "ops"}: __proto__ is not a field name`));
      else findProtoKeys(value[key], [...path, key], out, depth + 1);
    }
  }
}

/** The line after the errors of the first failing op, when later ops were skipped. */
export function skippedOpsLine(failed: number): string {
  return `ops.${failed + 1} and later were not checked. Fix ops.${failed} and send the whole call again.`;
}

class Reducer {
  private readonly tabs: WorkspaceTab[];
  private readonly errors: string[] = [];
  /** By element id: the last code view added under an id is the one kept. */
  private readonly codeViews = new Map<string, SurfacePayloadV3>();
  /** Code view elements whose title a set_element changed in this call. */
  private readonly retitled = new Set<string>();
  /** By element id: a stored code view edited in this call, its document as the edits so far left it. */
  private readonly codeEdits = new Map<string, PendingCodeEdit & { gathered: GatheredData }>();
  private readonly added: string[] = [];
  private readonly changed: string[] = [];
  private readonly removed: Array<{ id: string; label: string }> = [];
  private readonly touched: string[] = [];

  constructor(
    private readonly base: Omit<WorkspacePayload, "rev"> | null,
    private readonly env: OpsEnv,
  ) {
    this.tabs = structuredClone(base?.tabs ?? []);
  }

  run(ops: Op[]): ApplyResult {
    // Stop at the first failing op: later ops would run against a state without its effect, and
    // their errors would point away from the real mistake.
    for (let i = 0; i < ops.length; i += 1) {
      this.apply(ops[i], `ops.${i}`);
      if (this.errors.length === 0) continue;
      if (i === ops.length - 1) return { ok: false, errors: this.errors.slice(0, ERRORS_MAX) };
      return { ok: false, errors: [...this.errors.slice(0, ERRORS_MAX - 1), skippedOpsLine(i)] };
    }

    const exists = (tabId: string) => this.tabs.some((t) => t.id === tabId);
    const last = (ids: string[]) => [...ids].reverse().find(exists);
    const baseFocus = this.base?.focusTabId ?? null;
    const focusTabId = last(this.added) ?? last(this.changed) ?? (baseFocus !== null && exists(baseFocus) ? baseFocus : null);
    const next: Omit<WorkspacePayload, "rev"> = { variant: 1, version: 3, focusTabId, tabs: this.tabs };

    const checked = WorkspacePayloadSchema.safeParse({ ...next, rev: 0 });
    if (!checked.success) {
      return { ok: false, errors: checked.error.issues.slice(0, ERRORS_MAX).map((i) => line(`ops: ${this.payloadPath(i.path)}: ${issueMessage(i)}`)) };
    }

    const elements = this.tabs.flatMap((t) => t.elements);
    const elementExists = (elementId: string) => elements.some((e) => e.id === elementId);
    const addedIds = unique(this.added).filter(exists);
    return {
      ok: true,
      next,
      codeViews: elements.flatMap((e) => {
        const pending = e.type === "CodeView" && e.surfaceId === PENDING_SURFACE_ID && !this.codeEdits.has(e.id);
        const payload = pending ? this.codeViews.get(e.id) : undefined;
        return payload ? [{ elementId: e.id, payload }] : [];
      }),
      codeEdits: elements.flatMap((e) => {
        const edit = e.type === "CodeView" && e.surfaceId === PENDING_SURFACE_ID ? this.codeEdits.get(e.id) : undefined;
        return edit ? [{ elementId: e.id, fromSurfaceId: edit.fromSurfaceId, payload: edit.payload }] : [];
      }),
      changes: {
        addedTabIds: addedIds,
        changedTabIds: unique(this.changed).filter((t) => exists(t) && !addedIds.includes(t)),
        removedTabLabels: this.removed.filter((r) => !this.added.includes(r.id)).map((r) => r.label),
        elementIds: unique(this.touched).filter(elementExists),
      },
    };
  }

  /** A final-check path with tab and element positions shown as their ids. */
  private payloadPath(path: readonly PropertyKey[]): string {
    const out: string[] = [];
    let tab: WorkspaceTab | undefined;
    for (let k = 0; k < path.length; k += 1) {
      const p = path[k];
      if (typeof p === "number" && path[k - 1] === "tabs") {
        tab = this.tabs[p];
        out.push(tab?.id ?? String(p));
      } else if (typeof p === "number" && path[k - 1] === "elements") {
        out.push(tab?.elements[p]?.id ?? String(p));
      } else {
        out.push(issuePath([p]));
      }
    }
    return out.join(".") || "workspace";
  }

  private fail(at: string, message: string): void {
    this.errors.push(line(`${at}: ${message}`));
  }

  /** Runs `body`; true when it added no error. Bodies validate fully before they mutate. */
  private clean(body: () => void): boolean {
    const before = this.errors.length;
    body();
    return this.errors.length === before;
  }

  private tab(tabId: string): WorkspaceTab | undefined {
    return this.tabs.find((t) => t.id === tabId);
  }

  private locate(elementId: string): { tab: WorkspaceTab; index: number } | null {
    for (const tab of this.tabs) {
      const index = tab.elements.findIndex((e) => e.id === elementId);
      if (index >= 0) return { tab, index };
    }
    return null;
  }

  private label(text: string, at: string): string | null {
    const label = safeText(text, TEXT_MAX);
    if (label.length === 0) {
      this.fail(at, "must not be empty");
      return null;
    }
    return label;
  }

  private apply(op: Op, at: string): void {
    switch (op.op) {
      case "add_tab":
        return this.addTab(op, at);
      case "rename_tab": {
        const tab = this.tab(op.tabId);
        if (!tab) return this.fail(`${at}.tabId`, `no tab ${op.tabId}`);
        const label = this.label(op.label, `${at}.label`);
        if (label === null) return;
        tab.label = label;
        this.changed.push(tab.id);
        return;
      }
      case "remove_tab": {
        if (this.env.fromView) return this.fail(`${at}.op`, REMOVE_FROM_VIEW_MESSAGE);
        const index = this.tabs.findIndex((t) => t.id === op.tabId);
        if (index < 0) return this.fail(`${at}.tabId`, `no tab ${op.tabId}`);
        const [tab] = this.tabs.splice(index, 1);
        this.removed.push({ id: tab.id, label: tab.label });
        return;
      }
      case "set_tab_state": {
        const tab = this.tab(op.tabId);
        if (!tab) return this.fail(`${at}.tabId`, `no tab ${op.tabId}`);
        tab.state = op.state;
        this.changed.push(tab.id);
        return;
      }
      case "add_element":
        return this.addElement(op, at);
      case "set_element":
        return this.setElement(op, at);
      case "move_element":
        return this.moveElement(op, at);
      case "remove_element": {
        if (this.env.fromView) return this.fail(`${at}.op`, REMOVE_FROM_VIEW_MESSAGE);
        const loc = this.locate(op.elementId);
        if (!loc) return this.fail(`${at}.elementId`, `no element ${op.elementId}`);
        if (loc.tab.elements.length === 1) {
          return this.fail(`${at}.elementId`, `${op.elementId} is the last element of tab ${loc.tab.id}; use remove_tab to remove the tab`);
        }
        loc.tab.elements.splice(loc.index, 1);
        this.changed.push(loc.tab.id);
        return;
      }
      case "edit_code":
        return this.editCode(op, at);
    }
  }

  private addTab(op: Extract<Op, { op: "add_tab" }>, at: string): void {
    if (this.tabs.length >= WORKSPACE_LIMITS.tabs) return this.fail(`${at}.op`, TABS_FULL_MESSAGE);
    let label: string | null = null;
    const elements: WorkspaceElement[] = [];
    const ok = this.clean(() => {
      if (this.tab(op.tabId)) this.fail(`${at}.tabId`, `a tab ${op.tabId} already exists`);
      label = this.label(op.label, `${at}.label`);
      if (op.after !== undefined && !this.tab(op.after)) this.fail(`${at}.after`, `no tab ${op.after}`);
      const ids = new Set<string>();
      op.elements.forEach((input, k) => {
        const stored = this.newElement(input, `${at}.elements.${k}`, ids);
        if (stored) elements.push(stored);
        ids.add(input.id);
      });
    });
    if (!ok || label === null) return;
    const tab: WorkspaceTab = { id: op.tabId, label, ...(op.state ? { state: op.state } : {}), elements };
    const index = op.after === undefined ? this.tabs.length : this.tabs.findIndex((t) => t.id === op.after) + 1;
    this.tabs.splice(index, 0, tab);
    this.added.push(tab.id);
    this.touched.push(...elements.map((e) => e.id));
  }

  private addElement(op: Extract<Op, { op: "add_element" }>, at: string): void {
    const tab = this.tab(op.tabId);
    if (!tab) return this.fail(`${at}.tabId`, `no tab ${op.tabId}`);
    if (tab.elements.length >= WORKSPACE_LIMITS.elementsPerTab) {
      return this.fail(`${at}.tabId`, `tab ${tab.id} has ${WORKSPACE_LIMITS.elementsPerTab} elements, the most a tab holds; remove one or add a tab`);
    }
    let index = tab.elements.length;
    let stored: WorkspaceElement | null = null;
    const ok = this.clean(() => {
      if (op.after === null) index = 0;
      else if (op.after !== undefined) {
        const after = tab.elements.findIndex((e) => e.id === op.after);
        if (after < 0) this.fail(`${at}.after`, `no element ${op.after} in tab ${tab.id}`);
        index = after + 1;
      }
      stored = this.newElement(op.element, `${at}.element`, new Set());
    });
    if (!ok || stored === null) return;
    tab.elements.splice(index, 0, stored);
    this.changed.push(tab.id);
    this.touched.push(op.element.id);
  }

  private moveElement(op: Extract<Op, { op: "move_element" }>, at: string): void {
    const loc = this.locate(op.elementId);
    if (!loc) return this.fail(`${at}.elementId`, `no element ${op.elementId}`);
    const target = this.tab(op.tabId ?? loc.tab.id);
    if (!target) return this.fail(`${at}.tabId`, `no tab ${op.tabId}`);
    if (target !== loc.tab) {
      if (loc.tab.elements.length === 1) {
        return this.fail(`${at}.elementId`, `${op.elementId} is the last element of tab ${loc.tab.id}; use remove_tab to remove the tab`);
      }
      if (target.elements.length >= WORKSPACE_LIMITS.elementsPerTab) {
        return this.fail(`${at}.tabId`, `tab ${target.id} has ${WORKSPACE_LIMITS.elementsPerTab} elements, the most a tab holds`);
      }
    }
    if (typeof op.after === "string" && (op.after === op.elementId || !target.elements.some((e) => e.id === op.after))) {
      return this.fail(`${at}.after`, `no other element ${op.after} in tab ${target.id}`);
    }
    const [element] = loc.tab.elements.splice(loc.index, 1);
    const index =
      op.after === null ? 0 : op.after === undefined ? target.elements.length : target.elements.findIndex((e) => e.id === op.after) + 1;
    target.elements.splice(index, 0, element);
    if (target !== loc.tab) this.changed.push(loc.tab.id);
    this.changed.push(target.id);
    this.touched.push(element.id);
  }

  // -- Elements --------------------------------------------------------------

  private checkJob(jobIdText: string, at: string): void {
    if (!Object.hasOwn(this.env.turn.jobs, jobIdText)) this.fail(at, `job ${shownJob(jobIdText)} was not read this turn`);
  }

  private review(jobIdText: string): ReviewFacts | undefined {
    return Object.hasOwn(this.env.turn.reviews, jobIdText) ? this.env.turn.reviews[jobIdText] : undefined;
  }

  private checkEvidence(jobIdText: string, rows: ReadonlyArray<{ requirementIndex: number }> | undefined, at: string): void {
    if (!rows || rows.length === 0) return;
    const review = this.review(jobIdText);
    if (!review) return this.fail(at, `no review of ${shownJob(jobIdText)} was read this turn`);
    rows.forEach((r, k) => {
      if (r.requirementIndex >= review.requirements.length) {
        this.fail(`${at}.${k}.requirementIndex`, `the review has no requirement ${r.requirementIndex}`);
      }
    });
  }

  private metricSpec(value: unknown, at: string): MetricSpec | null {
    const ref = z.number().int().min(0).safeParse(value);
    if (!ref.success) {
      this.fail(at, "must be the index of a metric read this turn");
      return null;
    }
    const result = this.env.turn.metrics[ref.data];
    if (!result) {
      this.fail(at, `no metric ${ref.data} was read this turn`);
      return null;
    }
    return result.spec;
  }

  /** Checks a stored element against the stored schema, naming failures under `at`. */
  private stored(draft: unknown, at: (path: readonly PropertyKey[]) => string): WorkspaceElement | null {
    const parsed = WorkspaceElementSchema.safeParse(draft);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) this.fail(at(issue.path), issueMessage(issue));
    return null;
  }

  /** A new element in its stored shape, with its bindings checked; null after an error. */
  private newElement(input: NewElement, at: string, alsoTaken: ReadonlySet<string>): WorkspaceElement | null {
    if (alsoTaken.has(input.id) || this.locate(input.id)) this.fail(`${at}.id`, `an element ${input.id} already exists`);
    let draft: Record<string, unknown>;
    switch (input.type) {
      case "TradeoffMatrix":
        input.jobIds.forEach((j, k) => this.checkJob(j, `${at}.jobIds.${k}`));
        draft = input;
        break;
      case "JobSpotlight":
        this.checkJob(input.jobId, `${at}.jobId`);
        draft = input;
        break;
      case "ApplicationWorkspace": {
        this.checkJob(input.jobId, `${at}.jobId`);
        this.checkEvidence(input.jobId, input.evidenceRows, `${at}.evidenceRows`);
        // The fingerprint describes the review the evidence rows were written against: none without rows.
        const fingerprint = input.evidenceRows?.length ? reviewFingerprint(this.review(input.jobId)) : undefined;
        draft = { ...input, ...(fingerprint ? { reviewFingerprint: fingerprint } : {}) };
        break;
      }
      case "FunnelDiagnostic": {
        const { stageMetricRef, trendMetricRef, responseRateMetricRef, ...rest } = input;
        draft = { ...rest };
        const refs = { stageMetricRef, trendMetricRef, responseRateMetricRef };
        for (const field of Object.keys(METRIC_FIELDS).filter(isMetricRefField)) {
          if (refs[field] === undefined) continue;
          const spec = this.metricSpec(refs[field], `${at}.${field}`);
          if (spec) draft[METRIC_FIELDS[field]] = spec;
        }
        break;
      }
      case "ProfileSummary":
      case "Callout":
        draft = input;
        break;
      case "CodeView":
        return this.newCodeView(input, at);
    }
    return this.stored(draft, (path) => `${at}.${issuePath(path)}`);
  }

  /**
   * A code view document, new or edited, through the one gate both paths share: well-formed text
   * (jsonb refuses an unpaired surrogate), then validateSurfaceV3 against `gathered`. Null after an error.
   */
  private checkedDocument(payload: SurfacePayloadV3, gathered: GatheredData, at: string): SurfacePayloadV3 | null {
    if (!payload.html.isWellFormed()) {
      this.errors.push(line(`${at}.${NOT_WELL_FORMED_LINE}`));
      return null;
    }
    if (hasClosingTag("code_view", payload.html)) {
      this.errors.push(line(`${at}.${CLOSING_TAG_LINE}`));
      return null;
    }
    if (!wellFormed(payload)) {
      this.errors.push(line(`${at}.${NOT_WELL_FORMED_PAYLOAD_LINE}`));
      return null;
    }
    const checked = validateSurfaceV3(payload, gathered);
    if (checked.ok) return checked.payload;
    for (const e of checked.errors) this.errors.push(line(`${at}.${e}`));
    return null;
  }

  private newCodeView(input: z.infer<typeof NewCodeViewSchema>, at: string): WorkspaceElement | null {
    if (!this.env.codeViewsEnabled) {
      this.fail(`${at}.type`, "code views are turned off; use a native element");
      return null;
    }
    if (input.html === OMITTED_DOCUMENT) {
      this.fail(`${at}.html`, OMITTED_DOCUMENT_LINE);
      return null;
    }
    const title = this.label(input.title, `${at}.title`);
    if (title === null) return null;
    const checked = this.checkedDocument(
      { variant: 3, title, html: input.html, ...(input.hostActions ? { hostActions: input.hostActions } : {}) },
      this.env.turn,
      at,
    );
    if (checked === null) return null;
    this.codeViews.set(input.id, checked);
    // A stored view of this id edited earlier in the call was removed; this new one replaces it.
    this.codeEdits.delete(input.id);
    return this.stored({ id: input.id, type: "CodeView", title, surfaceId: PENDING_SURFACE_ID }, (path) => `${at}.${issuePath(path)}`);
  }

  /**
   * `edit_code` (S7.2): the edits applied to the element's document as it stands in this call, and the
   * whole result validated. A stored view's edited row keeps the old row's title, host actions and
   * gathered data, so it is validated against that data, not this turn's; a view added earlier in the
   * call is edited in place and stays one new row.
   */
  private editCode(op: Extract<Op, { op: "edit_code" }>, at: string): void {
    if (!this.env.codeViewsEnabled) return this.fail(`${at}.op`, CODE_EDIT_OFF_MESSAGE);
    const loc = this.locate(op.elementId);
    if (!loc) return this.fail(`${at}.elementId`, `no element ${op.elementId}`);
    const el = loc.tab.elements[loc.index];
    if (el.type !== "CodeView") return this.fail(`${at}.elementId`, `${op.elementId} is a ${el.type}; edit_code changes only a CodeView`);

    const edited = this.codeEdits.get(el.id);
    const added = el.surfaceId === PENDING_SURFACE_ID && !edited ? this.codeViews.get(el.id) : undefined;
    const row = el.surfaceId !== PENDING_SURFACE_ID && Object.hasOwn(this.env.codeRows, el.surfaceId) ? this.env.codeRows[el.surfaceId] : undefined;
    const source =
      el.surfaceId === PENDING_SURFACE_ID
        ? (edited ?? (added ? { fromSurfaceId: null, payload: added, gathered: this.env.turn } : undefined))
        : row?.mountable
          ? { fromSurfaceId: el.surfaceId, payload: row.payload, gathered: row.gathered }
          : undefined;
    if (!source) return this.fail(`${at}.elementId`, CODE_VIEW_NOT_EDITABLE_MESSAGE);

    const copied = op.edits.flatMap((e, i) => [
      ...(e.find === OMITTED_DOCUMENT ? [`${at}.edits.${i}.find`] : []),
      ...(e.replace === OMITTED_DOCUMENT ? [`${at}.edits.${i}.replace`] : []),
    ]);
    for (const path of copied) this.fail(path, OMITTED_DOCUMENT_LINE);
    if (copied.length > 0) return;
    const result = applyCodeEdits(source.payload.html, op.edits);
    if (!result.ok) {
      for (const e of result.errors) this.errors.push(line(`${at}.${e}`));
      return;
    }
    // A stored view retitled earlier in this call: its new row takes the element's title.
    const title = source.fromSurfaceId !== null && this.retitled.has(el.id) ? el.title : source.payload.title;
    const checked = this.checkedDocument({ ...source.payload, title, html: result.html }, source.gathered, at);
    if (checked === null) return;
    if (source.fromSurfaceId === null) {
      this.codeViews.set(el.id, checked);
    } else {
      this.codeEdits.set(el.id, { elementId: el.id, fromSurfaceId: source.fromSurfaceId, payload: checked, gathered: source.gathered });
      loc.tab.elements[loc.index] = { ...el, surfaceId: PENDING_SURFACE_ID };
    }
    this.changed.push(loc.tab.id);
    this.touched.push(el.id);
  }

  private setElement(op: Extract<Op, { op: "set_element" }>, at: string): void {
    const loc = this.locate(op.elementId);
    if (!loc) return this.fail(`${at}.elementId`, `no element ${op.elementId}`);
    const el = loc.tab.elements[loc.index];
    const set = op.set ?? {};
    const unset = op.unset ?? [];
    if (Object.keys(set).length === 0 && unset.length === 0 && !op.addJobIds && !op.removeJobIds) {
      return this.fail(`${at}.op`, "set_element needs set, unset, addJobIds or removeJobIds");
    }
    const allow = SET_ALLOWLIST[el.type];
    const required = REQUIRED_FIELDS[el.type] ?? [];
    const draft: Record<string, unknown> = { ...el };

    const ok = this.clean(() => {
      for (const [field, value] of Object.entries(set)) {
        const name = safeField(field);
        const fieldAt = name ? `${at}.set.${name}` : `${at}.set`;
        if (!allow.includes(field)) {
          this.fail(fieldAt, `${el.type} does not accept ${name ?? "that field"}`);
        } else if (unset.includes(field)) {
          this.fail(fieldAt, `${field} is both set and unset`);
        } else if (el.type === "FunnelDiagnostic" && isMetricRefField(field)) {
          const spec = this.metricSpec(value, fieldAt);
          if (spec) draft[METRIC_FIELDS[field]] = spec;
        } else if (field === "title" && typeof value === "string") {
          const title = this.label(value, fieldAt);
          if (title !== null) draft.title = title;
        } else {
          draft[field] = value;
        }
      }
      unset.forEach((field, k) => {
        const name = safeField(field) ?? "that field";
        if (!allow.includes(field)) this.fail(`${at}.unset.${k}`, `${el.type} does not accept ${name}`);
        else if (required.includes(field)) this.fail(`${at}.unset.${k}`, `${field} is required on ${el.type} and cannot be unset`);
        else delete draft[isMetricRefField(field) ? METRIC_FIELDS[field] : field];
      });
      if (op.addJobIds || op.removeJobIds) this.editJobList(el, op, set, draft, at);
    });
    if (!ok) return;

    const parsed = this.stored(draft, (path) => {
      const [head] = path;
      return typeof head === "string" && Object.hasOwn(set, head) ? `${at}.set.${issuePath(path)}` : `${at}.${issuePath(path)}`;
    });
    if (!parsed) return;

    let next: WorkspaceElement = parsed;
    const bound = this.clean(() => {
      if (parsed.type === "TradeoffMatrix" && Object.hasOwn(set, "jobIds")) {
        parsed.jobIds.forEach((j, k) => this.checkJob(j, `${at}.set.jobIds.${k}`));
      }
      if (parsed.type === "ApplicationWorkspace") {
        if (Object.hasOwn(set, "evidenceRows")) this.checkEvidence(parsed.jobId, parsed.evidenceRows, `${at}.set.evidenceRows`);
        // The fingerprint describes the review the evidence rows were written against, and nothing else
        // (stage 3 review F2): rows replaced in this call re-pin it to this turn's review; no rows, no
        // fingerprint; any other change (highlights, defaultTab) leaves it exactly as it was.
        const { reviewFingerprint: _pinned, ...unpinned } = parsed;
        if (!parsed.evidenceRows?.length) next = unpinned;
        else if (Object.hasOwn(set, "evidenceRows")) {
          const fingerprint = reviewFingerprint(this.review(parsed.jobId));
          next = fingerprint ? { ...unpinned, reviewFingerprint: fingerprint } : unpinned;
        }
      }
    });
    if (!bound) return;
    loc.tab.elements[loc.index] = next;
    // A code view whose row is written by this call (added, or edited by edit_code) keeps the
    // element's title in that row. A stored view only retitled keeps its row, and the row its title.
    if (next.type === "CodeView" && Object.hasOwn(set, "title")) {
      this.retitled.add(next.id);
      const edited = this.codeEdits.get(next.id);
      const pending = next.surfaceId === PENDING_SURFACE_ID && !edited ? this.codeViews.get(next.id) : undefined;
      if (edited) this.codeEdits.set(next.id, { ...edited, payload: { ...edited.payload, title: next.title } });
      if (pending) this.codeViews.set(next.id, { ...pending, title: next.title });
    }
    this.changed.push(loc.tab.id);
    this.touched.push(next.id);
  }

  /** `addJobIds` / `removeJobIds` on a TradeoffMatrix: remove first, then add, keeping 2 to 8 distinct ids. */
  private editJobList(
    el: WorkspaceElement,
    op: Extract<Op, { op: "set_element" }>,
    set: Record<string, unknown>,
    draft: Record<string, unknown>,
    at: string,
  ): void {
    const field = op.addJobIds ? "addJobIds" : "removeJobIds";
    if (el.type !== "TradeoffMatrix") return this.fail(`${at}.${field}`, "only a TradeoffMatrix takes addJobIds or removeJobIds");
    if (Object.hasOwn(set, "jobIds")) return this.fail(`${at}.${field}`, "use either set.jobIds or addJobIds and removeJobIds");
    const list = [...el.jobIds];
    const ok = this.clean(() => {
      (op.removeJobIds ?? []).forEach((j, k) => {
        const index = list.indexOf(j);
        if (index < 0) this.fail(`${at}.removeJobIds.${k}`, `job ${shownJob(j)} is not in the matrix`);
        else list.splice(index, 1);
      });
      (op.addJobIds ?? []).forEach((j, k) => {
        if (!Object.hasOwn(this.env.turn.jobs, j)) this.fail(`${at}.addJobIds.${k}`, `job ${shownJob(j)} was not read this turn`);
        else if (list.includes(j)) this.fail(`${at}.addJobIds.${k}`, `job ${shownJob(j)} is already in the matrix`);
        else list.push(j);
      });
    });
    if (!ok) return;
    if (list.length < 2 || list.length > 8) return this.fail(`${at}.${field}`, "a TradeoffMatrix needs 2 to 8 jobs");
    draft.jobIds = list;
  }
}

/** True when every string in `value`, at any depth, is well-formed UTF-16. */
function wellFormed(value: unknown): boolean {
  if (typeof value === "string") return value.isWellFormed();
  if (Array.isArray(value)) return value.every(wellFormed);
  if (isRecord(value)) return Object.values(value).every(wellFormed);
  return true;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}
