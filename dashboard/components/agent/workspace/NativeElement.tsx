"use client";

import { useMemo } from "react";
import { Card } from "@astryxdesign/core/Card";
import { CalloutBlock } from "@/components/agent/blocks/CalloutBlock";
import { ProfileReadbackBlock } from "@/components/agent/blocks/ProfileReadbackBlock";
import type { BlockRows, OnIntent } from "@/components/agent/blocks/types";
import { ApplicationWorkspaceSection } from "@/components/agent/native/ApplicationWorkspaceSection";
import { FunnelDiagnosticSection } from "@/components/agent/native/FunnelDiagnosticSection";
import { JobSpotlightSection } from "@/components/agent/native/JobSpotlightSection";
import { TradeoffMatrixSection } from "@/components/agent/native/TradeoffMatrixSection";
import type { GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import type { HostWorkspaceElement } from "@/lib/agent/workspace/host";
import "./workspace-layout.css";

// One native element of a stored workspace (spec 10 S8.1; plan Task 3.5): the app draws it with the
// section components NativeSurfaceRenderer uses (which stays for legacy rows), from the workspace's
// live data. Its tab's reactive state comes from the pane. Evidence staleness is judged per element
// (`rows.staleEvidenceElements`), so the job-keyed field the section reads is set for this element.

export function NativeElement({
  element,
  gathered,
  rows,
  state,
  initialState,
  onStateChange,
  onIntent,
  onSteer,
}: {
  element: Extract<HostWorkspaceElement, { kind: "native" }>;
  gathered: GatheredData;
  rows: BlockRows;
  state: ReactiveSurfaceState;
  initialState?: ReactiveSurfaceState;
  onStateChange(patch: Partial<ReactiveSurfaceState>): void;
  onIntent: OnIntent;
  onSteer?: (text: string) => void;
}) {
  const { section } = element;
  const stale = section.type === "ApplicationWorkspace" && (rows.staleEvidenceElements?.includes(element.id) ?? false);
  const staleJobId = section.type === "ApplicationWorkspace" ? section.jobId : null;
  const ownRows = useMemo<BlockRows>(() => ({ ...rows, staleEvidence: stale && staleJobId !== null ? [staleJobId] : [] }), [rows, stale, staleJobId]);

  return (
    <div className="agent-view" data-view>
      <Card padding={4} className="agent-view-card" data-native-element={element.id}>
        {section.type === "TradeoffMatrix" ? (
          <TradeoffMatrixSection
            section={section}
            gathered={gathered}
            rows={ownRows}
            state={state}
            initialWeights={initialState?.weights}
            onStateChange={onStateChange}
            onIntent={onIntent}
            onSteer={onSteer}
          />
        ) : section.type === "ApplicationWorkspace" ? (
          <ApplicationWorkspaceSection
            section={section}
            gathered={gathered}
            rows={ownRows}
            state={state}
            onStateChange={onStateChange}
            onIntent={onIntent}
            onSteer={onSteer}
          />
        ) : section.type === "FunnelDiagnostic" ? (
          <FunnelDiagnosticSection section={section} gathered={gathered} rows={ownRows} state={state} onStateChange={onStateChange} onIntent={onIntent} />
        ) : section.type === "JobSpotlight" ? (
          <JobSpotlightSection section={section} gathered={gathered} rows={ownRows} onIntent={onIntent} />
        ) : section.type === "ProfileSummary" ? (
          <ProfileReadbackBlock block={{ type: "ProfileReadback", note: section.note }} gathered={gathered} />
        ) : (
          <CalloutBlock block={{ type: "Callout", tone: section.tone, text: section.text }} />
        )}
      </Card>
    </div>
  );
}
