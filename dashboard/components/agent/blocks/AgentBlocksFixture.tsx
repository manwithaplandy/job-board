"use client";

import { BlockList } from "./BlockList";
import { FIXTURE_GATHERED, JOBS_FIXTURE_ROWS, JOBS_FIXTURE_PAYLOAD, PREP_FIXTURE_GATHERED, PREP_FIXTURE_ROWS, PREP_FIXTURE_PAYLOAD } from "./agentBlocksFixtureData";

// The gallery's variant 1 blocks (visual fixtures agent-blocks-*): the production blocks
// with fixed gathered data and inert intents. The handler lives here because a server
// component cannot pass functions to client components. The data is in agentBlocksFixtureData.ts.
export { FIXTURE_GATHERED, JOBS_FIXTURE_ROWS, JOBS_FIXTURE_PAYLOAD, PREP_FIXTURE_GATHERED, PREP_FIXTURE_ROWS, PREP_FIXTURE_PAYLOAD } from "./agentBlocksFixtureData";

const inert = () => {};

export function AgentBlocksJobsFixture() {
  return <BlockList surfaceKey="fixture-jobs" payload={JOBS_FIXTURE_PAYLOAD} gathered={FIXTURE_GATHERED} rows={JOBS_FIXTURE_ROWS} onIntent={inert} />;
}

export function AgentBlocksPrepFixture() {
  return <BlockList surfaceKey="fixture-prep" payload={PREP_FIXTURE_PAYLOAD} gathered={PREP_FIXTURE_GATHERED} rows={PREP_FIXTURE_ROWS} onIntent={inert} />;
}
