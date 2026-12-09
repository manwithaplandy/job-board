"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { undoAgentAction } from "@/app/actions/agent";
import { Announce, ArmedButton, DetailDisclosure, useFocusReplacement } from "@/components/rolefit/detailControls";
import { useWorkspaceActions } from "@/components/workspaces/WorkspaceActions";
import { UNDO_REFUSALS } from "@/components/workspaces/AgentMarker";
import { EmptyLine } from "@/components/workspaces/WorkspaceParts";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import type { ActivityItem } from "@/lib/workspaces/activity";
import "./workspace-layout.css";

/** "2026-11-25 14:03 UTC": the same text on the server and in the browser. */
function when(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function ActivityRow({ item }: { item: ActivityItem }) {
  const router = useRouter();
  const undoAgent = useWorkspaceActions().undoAgent ?? undoAgentAction;
  const [pending, startTransition] = useTransition();
  const [undone, setUndone] = useState(item.undone);
  const [message, setMessage] = useState<{ text: string; refused: boolean } | null>(null);
  // The Undo button turns into "Undone": focus goes to that chip, not to <body>.
  const { arm, takeFocus } = useFocusReplacement();
  const inFlight = useRef(false);
  const undo = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    // Cleared where the press happens, not inside the transition (which commits its updates together with its end):
    // the old alert goes at once and a failure inserts a new one, which is announced again.
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await undoAgent(item.id);
        if (result.ok) {
          arm();
          setUndone(true);
          router.refresh();
        } else setMessage({ text: UNDO_REFUSALS[result.reason], refused: true });
      } catch {
        setMessage({ text: "Undo failed. Try again.", refused: false });
      } finally {
        inFlight.current = false;
      }
    });
  };
  return (
    <li className="workspace-activity__row">
      <HStack justify="between" align="center" wrap="wrap" gap={2}>
        <VStack gap={1} className="workspace-plain-text">
          <Text weight="semibold">{item.label}</Text>
          {item.subject && <Text type="supporting">{item.subject}</Text>}
          <Text type="supporting">
            <time dateTime={item.createdAt}>{when(item.createdAt)}</time>
          </Text>
        </VStack>
        <HStack gap={2} align="center" wrap="wrap">
          {item.unattended && <Badge label="While you were away" />}
          {undone ? (
            <span ref={takeFocus} tabIndex={-1}>
              <Badge label="Undone" />
            </span>
          ) : (
            <ArmedButton variant="ghost" label="Undo" isLoading={pending} onClick={undo} />
          )}
          <Announce>{pending ? "Undoing" : ""}</Announce>
        </HStack>
      </HStack>
      {message && <InlineAlert tone={message.refused ? "warning" : "danger"}>{message.text}</InlineAlert>}
    </li>
  );
}

/**
 * What the agent changed (spec 6.7), collapsed at the foot of the agent page and each
 * workspace page: newest first, whether it ran while the user was away, and Undo for
 * each change not yet undone. `items` is null when the read failed.
 */
export function ActivityPanel({ items }: { items: ActivityItem[] | null }) {
  return (
    <section className="workspace-activity" aria-label="Agent activity" data-workspace-activity>
      <DetailDisclosure title={`Agent activity${items && items.length > 0 ? ` (${items.length})` : ""}`}>
        {items === null ? (
          <EmptyLine>Activity could not be loaded. Reload the page to try again.</EmptyLine>
        ) : items.length === 0 ? (
          <EmptyLine>The agent has not changed anything yet.</EmptyLine>
        ) : (
          <VStack as="ol" gap={2} className="workspace-activity__list">
            {items.map((item) => (
              <ActivityRow key={item.id} item={item} />
            ))}
          </VStack>
        )}
      </DetailDisclosure>
    </section>
  );
}
