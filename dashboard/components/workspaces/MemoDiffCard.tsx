"use client";

import { useId, type ReactNode } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { RowActions } from "@/components/workspaces/WorkspaceParts";
import { diffMemo } from "@/lib/workspaces/memoCompile";
import { MEMO_SECTIONS } from "@/lib/workspaces/memoSchema";
import type { MemoDoc, MemoProposal } from "@/lib/workspaces/types";
import "./workspace-layout.css";

const LABELS = Object.fromEntries(MEMO_SECTIONS.map(({ key, label }) => [key, label])) as Record<keyof MemoDoc, string>;

function MemoText({ value }: { value: string }) {
  return value.trim() === ""
    ? <Text as="p" color="secondary"><em>(empty)</em></Text>
    : <Text as="p" className="workspace-plain-text">{value}</Text>;
}

/**
 * The fixed confirm card for a memo change (plan Task 1.8; the agent page reuses it in
 * Task 1.18). Presentational only: per changed section, before and after as plain
 * text, the rationale, and Approve, Edit and Decline, which the caller wires. A
 * proposal made against an older version can only be declined.
 */
export function MemoDiffCard({
  proposal,
  current,
  outdated = false,
  pending = false,
  onApprove,
  onEdit,
  onDecline,
  actions,
  emphasis = "normal",
  failure = null,
}: {
  proposal: MemoProposal;
  current: MemoDoc;
  outdated?: boolean;
  pending?: boolean;
  onApprove: () => void;
  onEdit: () => void;
  onDecline: () => void;
  /** Replaces Approve, Edit and Decline (the agent page's block, for an outdated proposal). */
  actions?: ReactNode;
  /** "main" gives Approve the main fill (the memo page sets it on the one proposal it leads with). The agent's renderers never do. */
  emphasis?: "normal" | "main";
  /** What to say when approving or declining this proposal failed, shown after its buttons. */
  failure?: string | null;
}) {
  const changes = diffMemo(current, proposal.proposedDoc);
  // From useId, not the proposal id: the agent page can show one proposal in two surfaces.
  const titleId = useId();
  return (
    <article aria-labelledby={titleId} data-workspace-proposal>
      {/* A proposal waits on the user: its card is edged in the accent colour, as it was before Astryx. */}
      <Card padding={4} variant="default" className="workspace-proposal-card">
        <VStack gap={3}>
          <HStack justify="between" align="center" wrap="wrap" gap={2}>
            <Text as="p" id={titleId} weight="bold">
              Proposed change to what you&apos;re looking for
            </Text>
            <Badge variant="highlight" label={proposal.source === "background" ? "Suggested by the agent" : "From your conversation"} />
          </HStack>
          {proposal.rationale && <Text as="p" color="secondary" className="workspace-plain-text">{proposal.rationale}</Text>}
          {changes.length === 0 ? (
            <Text as="p" color="secondary"><em>This proposal matches your current memo.</em></Text>
          ) : (
            changes.map((change) => (
              <VStack as="section" key={change.section} gap={3}>
                <Divider />
                <Text as="h3" weight="semibold">{LABELS[change.section]}</Text>
                <div className="workspace-diff-pair">
                  <VStack gap={1}>
                    <Text as="p" type="supporting" weight="semibold">Before</Text>
                    <MemoText value={change.before} />
                  </VStack>
                  <VStack gap={1}>
                    <Text as="p" type="supporting" weight="semibold">After</Text>
                    <MemoText value={change.after} />
                  </VStack>
                </div>
              </VStack>
            ))
          )}
          {outdated && (
            <p role="note" className="workspace-warning-text">
              <Text type="supporting" color="inherit">
                This was proposed against an older version of your memo, so it can no longer be approved.
              </Text>
            </p>
          )}
          <RowActions>
            {actions ?? (
              <>
                {!outdated && (
                  <>
                    <Button variant={emphasis === "main" ? "primary" : "secondary"} label="Approve" isDisabled={pending} onClick={onApprove} />
                    <Button variant="secondary" label="Edit" isDisabled={pending} onClick={onEdit} />
                  </>
                )}
                <Button variant="ghost" label="Decline" isDisabled={pending} onClick={onDecline} />
              </>
            )}
          </RowActions>
          {failure && <InlineAlert>{failure}</InlineAlert>}
        </VStack>
      </Card>
    </article>
  );
}
