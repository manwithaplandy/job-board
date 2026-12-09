"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { undoAgentAction } from "@/app/actions/agent";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { Announce, ArmedButton } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";

/** The fixed line for each undo refusal (shared by the activity panel and the agent page's undo toast). */
export const UNDO_REFUSALS = {
  changed_since: "This changed since",
  already_undone: "Already undone",
  not_found: "This can no longer be undone",
} as const;

/**
 * Marks a row the agent set, with a one-tap Undo of that write (plan Task 1.5). The
 * server re-reads the live row: when it moved on since the agent's write, undo refuses
 * with "This changed since" and the row is left alone. `onUndone` runs when the undo
 * went through, before the page refreshes (the board uses it to keep focus on the row).
 */
export function AgentMarker({ actionId, onUndone }: { actionId: number; onUndone?: () => void }) {
  const router = useRouter();
  const undoAgent = useWorkspaceActions().undoAgent ?? undoAgentAction;
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ text: string; refused: boolean } | null>(null);
  const undo = () =>
    startTransition(async () => {
      setMessage(null);
      try {
        const result = await undoAgent(actionId);
        if (result.ok) {
          onUndone?.();
          router.refresh();
        } else setMessage({ text: UNDO_REFUSALS[result.reason], refused: true });
      } catch {
        setMessage({ text: "Undo failed. Try again.", refused: false });
      }
    });
  return (
    <VStack gap={2}>
      <HStack gap={2} align="center" wrap="wrap">
        <Badge variant="highlight" label="by agent" />
        <ArmedButton variant="ghost" label="Undo" isLoading={pending} onClick={undo} />
        <Announce>{pending ? "Undoing" : ""}</Announce>
      </HStack>
      {/* An Alert: its icon and tone (an error for a failure, a warning for a refusal) and its own live region. */}
      {message && <Alert tone={message.refused ? "warning" : "danger"}>{message.text}</Alert>}
    </VStack>
  );
}
