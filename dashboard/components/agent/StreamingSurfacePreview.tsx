"use client";

import { Icon } from "@/components/ui/Icon";
import { VIEW_TITLE_MAX, WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import { safeText } from "@/lib/agent/workspace/text";

export type PreviewSkeletonKind = "matrix" | "workspace" | "funnel" | "spotlight" | "visual" | "generic";

export interface PartialSurfacePreview {
  title: string | null;
  sectionTypes: string[];
  skeleton: PreviewSkeletonKind;
  isVisual: boolean;
}

const KNOWN_SECTION_SKELETONS: Record<string, PreviewSkeletonKind> = {
  TradeoffMatrix: "matrix",
  ApplicationWorkspace: "workspace",
  FunnelDiagnostic: "funnel",
  JobSpotlight: "spotlight",
};

export type PreviewToolName = "present" | "present_visual" | "edit_workspace";

const asRecord = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/**
 * Streamed model text as the stored text would be: unsafe (bidi, zero-width, control) characters
 * removed, whitespace collapsed, capped at `max`. Null when nothing visible is left.
 */
const shownText = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const text = safeText(v, max);
  return text === "" ? null : text;
};
const tabLabel = (v: unknown) => shownText(v, WORKSPACE_LIMITS.labelMax);

/** The ops of a partial edit_workspace input that have arrived as objects, with their positions. */
function partialOps(input: unknown): Array<{ op: Record<string, unknown>; at: number }> {
  const ops = asRecord(input)?.ops;
  if (!Array.isArray(ops)) return [];
  return ops.flatMap((item, at) => {
    const op = asRecord(item);
    return op ? [{ op, at }] : [];
  });
}

/**
 * The tabs a streaming edit_workspace call is adding, for pending tabs in the bar (spec 10 S7.7):
 * each add_tab op whose label has arrived with something visible in it, cleaned and capped as a
 * stored label is, in order. The id holds an underscore, which a tab slug never does, so it can
 * never equal a real tab's id; it is still a valid DOM id. Never throws.
 */
export function pendingTabsOf(input: unknown): Array<{ id: string; label: string }> {
  return partialOps(input).flatMap(({ op, at }) => {
    const label = op.op === "add_tab" ? tabLabel(op.label) : null;
    return label ? [{ id: `pending_${at}`, label }] : [];
  });
}

/** The partial input of edit_workspace: the first added tab's label, and the types of the elements it adds. */
function parsePartialEdit(input: unknown): PartialSurfacePreview {
  let title: string | null = null;
  const sectionTypes: string[] = [];
  for (const { op } of partialOps(input)) {
    if (op.op === "add_tab") {
      title ??= tabLabel(op.label);
      for (const e of Array.isArray(op.elements) ? op.elements : []) {
        const type = asRecord(e)?.type;
        if (typeof type === "string") sectionTypes.push(type);
      }
    } else if (op.op === "add_element") {
      const type = asRecord(op.element)?.type;
      if (typeof type === "string") sectionTypes.push(type);
    }
  }
  const firstKnown = sectionTypes.find((t) => Object.hasOwn(KNOWN_SECTION_SKELETONS, t));
  return { title, sectionTypes, skeleton: firstKnown ? KNOWN_SECTION_SKELETONS[firstKnown] : "generic", isVisual: false };
}

/**
 * Safely parses partially streamed tool input from `present`, `present_visual` or
 * `edit_workspace`. Never throws on malformed, partial, or primitive inputs.
 */
export function parsePartialSurfacePreview(input: unknown, toolName: PreviewToolName): PartialSurfacePreview {
  if (toolName === "edit_workspace") return parsePartialEdit(input);
  const isVisual = toolName === "present_visual";
  const base: PartialSurfacePreview = {
    title: null,
    sectionTypes: [],
    skeleton: isVisual ? "visual" : "generic",
    isVisual,
  };
  if (!input || typeof input !== "object") return base;
  const raw = input as Record<string, unknown>;
  const payload = raw.payload && typeof raw.payload === "object" ? (raw.payload as Record<string, unknown>) : raw;

  const title = shownText(payload.title, VIEW_TITLE_MAX);
  if (isVisual) {
    return { title, sectionTypes: [], skeleton: "visual", isVisual: true };
  }

  const sectionTypes: string[] = [];
  if (Array.isArray(payload.sections)) {
    for (const item of payload.sections) {
      if (item && typeof item === "object" && typeof (item as Record<string, unknown>).type === "string") {
        sectionTypes.push((item as Record<string, unknown>).type as string);
      }
    }
  }
  const firstKnown = sectionTypes.find((t) => Object.hasOwn(KNOWN_SECTION_SKELETONS, t));
  const skeleton: PreviewSkeletonKind = firstKnown ? KNOWN_SECTION_SKELETONS[firstKnown] : "generic";

  return { title, sectionTypes, skeleton, isVisual: false };
}

export function StreamingSurfacePreview({
  toolName,
  input,
}: {
  toolName: PreviewToolName;
  input: unknown;
}) {
  const preview = parsePartialSurfacePreview(input, toolName);
  const heading = preview.title ?? (preview.isVisual ? "Building interactive visual…" : "Building view…");

  // Drawn in the workspace pane (spec 10 plan Task 1.5), whose header is the live region that
  // says the workspace is updating; this section is not a second one.
  return (
    <section
      className="rf-view rf-view--streaming"
      aria-busy="true"
      aria-label={heading}
      data-preview-kind={preview.skeleton}
    >
      <header className="rf-view__header">
        <div className="rf-view__heading">
          <h3 className="rf-view__title rf-view--streaming__title">
            <Icon name={preview.isVisual ? "sparkles" : "layers"} size={16} />
            <span>{heading}</span>
          </h3>
        </div>
      </header>
      <div className="rf-view__body rf-view--streaming__body" aria-hidden="true">
        {preview.skeleton === "matrix" ? (
          <div className="rf-stream-skel rf-stream-skel--matrix">
            <div className="rf-stream-skel__bar rf-stream-skel__bar--wide" />
            <div className="rf-stream-skel__grid">
              <div className="rf-stream-skel__cell" />
              <div className="rf-stream-skel__cell" />
              <div className="rf-stream-skel__cell" />
            </div>
          </div>
        ) : preview.skeleton === "workspace" ? (
          <div className="rf-stream-skel rf-stream-skel--workspace">
            <div className="rf-stream-skel__bar rf-stream-skel__bar--mid" />
            <div className="rf-stream-skel__split">
              <div className="rf-stream-skel__panel" />
              <div className="rf-stream-skel__panel" />
            </div>
          </div>
        ) : preview.skeleton === "funnel" ? (
          <div className="rf-stream-skel rf-stream-skel--funnel">
            <div className="rf-stream-skel__bar rf-stream-skel__bar--wide" />
            <div className="rf-stream-skel__bar rf-stream-skel__bar--mid" />
            <div className="rf-stream-skel__bar rf-stream-skel__bar--short" />
          </div>
        ) : preview.skeleton === "visual" ? (
          <div className="rf-stream-skel rf-stream-skel--visual">
            <div className="rf-stream-skel__chart" />
          </div>
        ) : (
          <div className="rf-stream-skel rf-stream-skel--generic">
            <div className="rf-stream-skel__bar rf-stream-skel__bar--wide" />
            <div className="rf-stream-skel__bar rf-stream-skel__bar--mid" />
            <div className="rf-stream-skel__bar rf-stream-skel__bar--short" />
          </div>
        )}
      </div>
    </section>
  );
}
