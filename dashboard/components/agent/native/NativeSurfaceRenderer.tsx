"use client";

import { useCallback, useState } from "react";
import { Divider } from "@astryxdesign/core/Divider";
import { VStack } from "@astryxdesign/core/VStack";
import { CalloutBlock } from "@/components/agent/blocks/CalloutBlock";
import { IntakeQuestionsBlock } from "@/components/agent/blocks/IntakeQuestionsBlock";
import { MemoDiffBlock } from "@/components/agent/blocks/MemoDiffBlock";
import { ProfileReadbackBlock } from "@/components/agent/blocks/ProfileReadbackBlock";
import type { BlockRows, OnIntent } from "@/components/agent/blocks/types";
import type { GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSurfacePayload, ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { ApplicationWorkspaceSection } from "./ApplicationWorkspaceSection";
import { FunnelDiagnosticSection } from "./FunnelDiagnosticSection";
import { JobSpotlightSection } from "./JobSpotlightSection";
import { TradeoffMatrixSection } from "./TradeoffMatrixSection";

const NO_ROWS: BlockRows = {};

/**
 * Renders a validated Reactive Native Surface (spec 09 S4): flushes sections inside one
 * unified surface separated by hairline dividers, shares local reactive state (or lifted
 * Split-Canvas state when provided), and dispatches grounded host intents immediately.
 */
export function NativeSurfaceRenderer({
  payload,
  gathered,
  rows = NO_ROWS,
  surfaceKey,
  onIntent,
  onSteer,
  liftedState,
  onLiftedStateChange,
}: {
  payload: ReactiveSurfacePayload;
  gathered: GatheredData;
  rows?: BlockRows;
  surfaceKey: string;
  onIntent: OnIntent;
  onSteer?: (text: string) => void;
  liftedState?: ReactiveSurfaceState;
  onLiftedStateChange?: (next: ReactiveSurfaceState) => void;
}) {
  const [localState, setLocalState] = useState<ReactiveSurfaceState>(() => payload.state ?? {});
  const state = liftedState ?? localState;

  const updateState = useCallback(
    (patch: Partial<ReactiveSurfaceState>) => {
      const next: ReactiveSurfaceState = { ...state, ...patch };
      if (onLiftedStateChange) onLiftedStateChange(next);
      else setLocalState(next);
    },
    [state, onLiftedStateChange],
  );

  return (
    <VStack gap={4} data-native-surface={surfaceKey}>
      {payload.sections.map((section, idx) => (
        <VStack gap={4} key={`${surfaceKey}:${idx}:${section.type}`}>
          {idx > 0 && <Divider />}
          {section.type === "TradeoffMatrix" ? (
            <TradeoffMatrixSection
              section={section}
              gathered={gathered}
              rows={rows}
              state={state}
              initialWeights={payload.state?.weights}
              onStateChange={updateState}
              onIntent={onIntent}
              onSteer={onSteer}
            />
          ) : section.type === "ApplicationWorkspace" ? (
            <ApplicationWorkspaceSection
              section={section}
              gathered={gathered}
              rows={rows}
              state={state}
              onStateChange={updateState}
              onIntent={onIntent}
              onSteer={onSteer}
            />
          ) : section.type === "FunnelDiagnostic" ? (
            <FunnelDiagnosticSection
              section={section}
              gathered={gathered}
              rows={rows}
              state={state}
              onStateChange={updateState}
              onIntent={onIntent}
            />
          ) : section.type === "JobSpotlight" ? (
            <JobSpotlightSection section={section} gathered={gathered} rows={rows} onIntent={onIntent} />
          ) : section.type === "MemoProposal" ? (
            <MemoDiffBlock block={{ type: "MemoDiff", proposalId: section.proposalId }} rows={rows} onIntent={onIntent} />
          ) : section.type === "IntakeForm" ? (
            <IntakeQuestionsBlock block={{ type: "IntakeQuestions", questions: section.questions }} onIntent={onIntent} />
          ) : section.type === "ProfileSummary" ? (
            <ProfileReadbackBlock block={{ type: "ProfileReadback", note: section.note }} gathered={gathered} />
          ) : (
            <CalloutBlock block={{ type: "Callout", tone: section.tone, text: section.text }} />
          )}
        </VStack>
      ))}
    </VStack>
  );
}
