"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { undoAgentAction } from "@/app/actions/agent";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { Announce } from "@/components/rolefit/detailControls";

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
  const [message, setMessage] = useState<string | null>(null);
  const undo = () =>
    startTransition(async () => {
      setMessage(null);
      try {
        const result = await undoAgent(actionId);
        if (result.ok) {
          onUndone?.();
          router.refresh();
        } else setMessage(UNDO_REFUSALS[result.reason]);
      } catch {
        setMessage("Undo failed. Try again.");
      }
    });
  return (
    <HStack gap={2} align="center" wrap="wrap">
      <Badge variant="highlight" label="by agent" />
      <Button variant="ghost" label="Undo" isLoading={pending} onClick={undo} />
      <Announce>{pending ? "Undoing" : ""}</Announce>
      {/* Always mounted, so a message that arrives is announced. */}
      <span role="status" className="workspace-warning-text">
        {message && <Text type="supporting" color="inherit">{message}</Text>}
      </span>
    </HStack>
  );
}
