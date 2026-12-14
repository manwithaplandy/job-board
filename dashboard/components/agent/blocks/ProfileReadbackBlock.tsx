"use client";

import type { GatheredData } from "@/lib/agent/gathered";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { Text } from "@astryxdesign/core/Text";
import { AgentText, BlockFrame, BlockNote } from "./shared";

type ProfileReadback = Extract<V1Block, { type: "ProfileReadback" }>;

export const NO_PROFILE_TEXT = "Your profile was not read in this conversation.";

function yesNo(value: boolean | null): string {
  return value === null ? "Not stated" : value ? "Yes" : "No";
}

function list(values: string[]): string {
  return values.length === 0 ? "Not found" : values.join(" · ");
}

/**
 * "Here is what I read" (spec 5(a) step 4): the fixed facts of the profile summary
 * the turn read (name, titles, experience, education, locations, work authorization),
 * from the deterministic parser, never from payload text. The agent adds an optional
 * plain-text note; corrections happen by talking.
 */
export function ProfileReadbackBlock({ block, gathered }: { block: ProfileReadback; gathered: GatheredData }) {
  const p = gathered.profile;
  return (
    <BlockFrame title="What I read from your résumé">
      {p === null ? (
        <BlockNote>{NO_PROFILE_TEXT}</BlockNote>
      ) : (
        <dl className="agent-block-facts">
          <div>
            <dt>
              <Text type="supporting" color="secondary" weight="semibold">
                Name
              </Text>
            </dt>
            <dd>
              <Text>{p.name ?? "Not found"}</Text>
            </dd>
          </div>
          <div>
            <dt>
              <Text type="supporting" color="secondary" weight="semibold">
                Titles
              </Text>
            </dt>
            <dd>
              <Text>{list(p.titles)}</Text>
            </dd>
          </div>
          <div>
            <dt>
              <Text type="supporting" color="secondary" weight="semibold">
                Experience
              </Text>
            </dt>
            <dd>
              <Text>{p.yearsOfExperience === null ? "Not found" : `${p.yearsOfExperience} years`}</Text>
            </dd>
          </div>
          <div>
            <dt>
              <Text type="supporting" color="secondary" weight="semibold">
                Education
              </Text>
            </dt>
            <dd>
              <Text>{list(p.education)}</Text>
            </dd>
          </div>
          <div>
            <dt>
              <Text type="supporting" color="secondary" weight="semibold">
                Preferred locations
              </Text>
            </dt>
            <dd>
              <Text>{list(p.preferredLocations)}</Text>
            </dd>
          </div>
          <div>
            <dt>
              <Text type="supporting" color="secondary" weight="semibold">
                Authorized to work
              </Text>
            </dt>
            <dd>
              <Text>{yesNo(p.workAuthorized)}</Text>
            </dd>
          </div>
          <div>
            <dt>
              <Text type="supporting" color="secondary" weight="semibold">
                Needs sponsorship
              </Text>
            </dt>
            <dd>
              <Text>{yesNo(p.needsSponsorship)}</Text>
            </dd>
          </div>
        </dl>
      )}
      {block.note && <AgentText text={block.note} />}
    </BlockFrame>
  );
}
