"use client";

import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { DetailDisclosure } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { EmptyLine, FactList } from "@/components/workspaces/WorkspaceParts";
import { MEMO_SECTIONS } from "@/lib/workspaces/memoSchema";
import type { MemoVersion } from "@/lib/workspaces/types";

const WHO: Record<MemoVersion["changedBy"], string> = {
  user: "You",
  proposal: "Agent proposal you approved",
  restore: "Restored",
};

/**
 * The memo's version history, newest first (plan Task 1.8): who made each version,
 * when, its text, and Restore, which saves that text as a new version (history is
 * never rewritten). The current version has no Restore.
 */
export function MemoVersions({
  versions,
  currentVersion,
  pending,
  onRestore,
  failure = null,
}: {
  versions: MemoVersion[];
  currentVersion: number;
  pending: boolean;
  onRestore: (version: number) => void;
  /** A failed Restore: the version and what to say beside it. */
  failure?: { version: number; text: string } | null;
}) {
  if (versions.length === 0) return <EmptyLine>No saved versions yet.</EmptyLine>;
  return (
    <VStack as="ol" gap={3} aria-label="Versions" className="workspace-list-plain">
      {versions.map((v) => (
        <VStack as="li" key={v.version} gap={2} className="workspace-versions__item">
          <HStack align="center" wrap="wrap" gap={3}>
            <Text weight="semibold">Version {v.version}</Text>
            <Text type="supporting">
              {WHO[v.changedBy]} · <time dateTime={v.createdAt}>{v.createdAt.slice(0, 10)}</time>
            </Text>
            {v.version === currentVersion ? (
              <Badge variant="success" label="Current" />
            ) : (
              <Button variant="secondary" label="Restore" isDisabled={pending} onClick={() => onRestore(v.version)} />
            )}
          </HStack>
          {failure?.version === v.version && <InlineAlert>{failure.text}</InlineAlert>}
          <DetailDisclosure title="Show text">
            <FactList
              facts={MEMO_SECTIONS.filter(({ key }) => v.doc[key].trim() !== "").map(({ key, label }) => ({ label, value: v.doc[key] }))}
            />
          </DetailDisclosure>
        </VStack>
      ))}
    </VStack>
  );
}
