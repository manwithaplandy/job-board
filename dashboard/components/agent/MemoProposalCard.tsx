"use client";

import { useRef } from "react";
import { executeMemoIntentAction } from "@/app/actions/agent";
import { MemoDiffBlock } from "@/components/agent/blocks/MemoDiffBlock";
import type { BlockRows } from "@/components/agent/blocks/types";
import type { ActionIntent, IntentOutcome } from "@/lib/agent/actions/intents";

// A memo change the agent proposed (propose_memo_change), drawn in the chat where it was
// proposed (spec 10 S9.2). It is the fixed memo card, read from the workspace's memo rows,
// never from tool text. Approve and Decline resolve it; Edit opens "What I'm looking for".

export function MemoProposalCard({
  threadId,
  proposalId,
  memo,
  onOutcome,
  onFailed,
  refresh,
}: {
  threadId: string;
  proposalId: string;
  memo: BlockRows["memo"] | null;
  /** AgentChat's handleOutcome: the toast, or the navigation of Edit. */
  onOutcome: (outcome: IntentOutcome) => void;
  onFailed: () => void;
  /** Reads the workspace and its memo again, so the card shows the proposal as settled. */
  refresh: () => void | Promise<void>;
}) {
  // One press at a time: a second press before the first answers would resolve a settled proposal.
  const inFlight = useRef(false);
  const onIntent = (intent: ActionIntent) => {
    if (inFlight.current) return;
    inFlight.current = true;
    void executeMemoIntentAction(threadId, intent).then(
      (outcome) => {
        inFlight.current = false;
        onOutcome(outcome);
        void refresh();
      },
      () => {
        inFlight.current = false;
        onFailed();
      },
    );
  };
  return <MemoDiffBlock block={{ type: "MemoDiff", proposalId }} rows={memo ? { memo } : {}} onIntent={onIntent} />;
}
