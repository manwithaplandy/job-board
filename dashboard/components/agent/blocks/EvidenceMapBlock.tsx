"use client";

import { Badge } from "@astryxdesign/core/Badge";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { resumeChecks } from "@/lib/rolefit/resumeChecks";
import { packageFields } from "./packageFields";
import { EVIDENCE_STALE } from "@/components/agent/native/liveStates";
import { badgeVariant } from "../tones";
import { AgentText, BlockFrame, BlockNote, Labelled, Unavailable, own } from "./shared";
import type { BlockRows } from "./types";

type EvidenceMap = Extract<V1Block, { type: "EvidenceMap" }>;

/**
 * Requirement to evidence (spec 5(c) step 3). Each requirement's text comes from the
 * job's review in gathered data, picked by index; the agent supplies only the evidence
 * sentence (plain text) and whether it is a gap. When the review itself marked a
 * requirement unmet that the agent did not call a gap, both are shown. Under the map,
 * the tailored résumé's failed mechanical checks (resumeChecks) are listed.
 */
export function EvidenceMapBlock({ block, gathered, rows }: { block: EvidenceMap; gathered: GatheredData; rows: BlockRows }) {
  const job = own(gathered.jobs, block.jobId);
  const review = own(gathered.reviews, block.jobId);
  if (!job || !review) {
    return (
      <BlockFrame title="Requirements and evidence">
        <Unavailable />
      </BlockFrame>
    );
  }
  if (rows.staleEvidence?.includes(block.jobId)) {
    return (
      <BlockFrame title={`Requirements and evidence for ${job.title}`}>
        <BlockNote>{EVIDENCE_STALE}</BlockNote>
      </BlockFrame>
    );
  }
  const { resume } = packageFields(rows.packages ? own(rows.packages, block.jobId) : null);
  const checks = resume ? resumeChecks(resume) : null;
  const failed = checks ? checks.checks.filter((c) => !c.pass) : [];
  const gaps = block.rows.filter((r) => r.gap).length;
  return (
    <BlockFrame title={`Requirements and evidence for ${job.title}`}>
      <BlockNote>{gaps === 0 ? "No gaps noted." : gaps === 1 ? "1 gap noted." : `${gaps} gaps noted.`}</BlockNote>
      <ol className="agent-block-evidence">
        {block.rows.map((row, i) => {
          const requirement = review.requirements[row.requirementIndex];
          if (!requirement) return null;
          return (
            <li key={i} data-gap={row.gap ? "true" : undefined}>
              <HStack gap={2} align="start" justify="between">
                <Text weight="semibold" className="agent-block-wrap">
                  {requirement.text}
                </Text>
                <Badge variant={badgeVariant(row.gap ? "warning" : "success")} label={row.gap ? "Gap" : "Evidence"} />
              </HStack>
              <AgentText text={row.evidence} />
              {!row.gap && !requirement.met && <BlockNote>The review marked this requirement as not met.</BlockNote>}
            </li>
          );
        })}
      </ol>
      {checks && (
        <Labelled label="Résumé checks">
          {failed.length === 0 ? (
            <BlockNote>{`All ${checks.total} checks pass.`}</BlockNote>
          ) : (
            <ul className="agent-block-bullets agent-block-meta" aria-label="Failed résumé checks">
              {failed.map((c) => (
                <li key={c.id}>{c.detail ? `${c.label} (${c.detail})` : c.label}</li>
              ))}
            </ul>
          )}
        </Labelled>
      )}
    </BlockFrame>
  );
}
