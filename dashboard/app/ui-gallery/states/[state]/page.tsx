import { AGENT_PAGE_FIXTURE_STATES } from "@/components/agent/agentPageFixtureStates";
import { VISUAL_STATE_KEYS, VisualStateFixture } from "@/components/ui/VisualStateFixture";

export const dynamicParams = false;

export function generateStaticParams() {
  return [...VISUAL_STATE_KEYS, ...AGENT_PAGE_FIXTURE_STATES].map((state) => ({ state }));
}

export default async function VisualFixturePage({ params }: { params: Promise<{ state: string }> }) {
  const { state } = await params;
  return <VisualStateFixture state={state} />;
}
