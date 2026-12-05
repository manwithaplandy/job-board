"use client";

import { Icon } from "@/components/ui/Icon";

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

/**
 * Safely parses partially streamed tool input from `present` or `present_visual`.
 * Never throws on malformed, partial, or primitive inputs.
 */
export function parsePartialSurfacePreview(input: unknown, toolName: "present" | "present_visual"): PartialSurfacePreview {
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

  const title = typeof payload.title === "string" && payload.title.trim() !== "" ? payload.title.trim() : null;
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
  const firstKnown = sectionTypes.find((t) => t in KNOWN_SECTION_SKELETONS);
  const skeleton: PreviewSkeletonKind = firstKnown ? KNOWN_SECTION_SKELETONS[firstKnown] : "generic";

  return { title, sectionTypes, skeleton, isVisual: false };
}

export function StreamingSurfacePreview({
  toolName,
  input,
}: {
  toolName: "present" | "present_visual";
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
