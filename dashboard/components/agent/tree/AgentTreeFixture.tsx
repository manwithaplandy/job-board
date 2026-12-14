"use client";

import { TreeRenderer } from "./TreeRenderer";
import { TREE_FIXTURE_GATHERED, TREE_FIXTURE_PAYLOAD } from "./agentTreeFixtureData";

// The data is in agentTreeFixtureData.ts, a plain module a server component can read.
export { TREE_FIXTURE_GATHERED, TREE_FIXTURE_PAYLOAD } from "./agentTreeFixtureData";

const inert = () => {};

export function AgentTreeFixture() {
  return <TreeRenderer payload={TREE_FIXTURE_PAYLOAD} gathered={TREE_FIXTURE_GATHERED} onIntent={inert} />;
}
