import { notFound } from "next/navigation";
import { AgentChat, StartConversation } from "@/components/agent/AgentChat";
import { AgentPageView } from "@/components/agent/AgentPageView";
import { agentPageProps } from "@/components/agent/agentPageFixtureData";
import { isAgentHarnessState } from "@/components/agent/agentPageFixtureStates";
import { TestDataBadge } from "@/components/agent/TestDataBadge";
import { AppHeader } from "@/components/shell/AppHeader";
import { AppShell } from "@/components/shell/AppShell";
import type { ActivityItem } from "@/lib/workspaces/activity";
import { AgentHarnessStubs } from "./AgentHarnessStubs";

export const dynamic = "force-dynamic";

// Two of the agent's own writes, for the sidebar's activity footer.
const ACTIVITY: ActivityItem[] = [
  { id: 1, label: "Moved a job on your shortlist", subject: "Senior Product Engineer at Acme Systems", unattended: false, undone: false, createdAt: "2026-11-25T12:00:00.000Z" },
  { id: 2, label: "Added a note to an application", subject: "Build Tools Lead at Globex", unattended: true, undone: false, createdAt: "2026-11-24T09:30:00.000Z" },
];

// The agent page with fixed threads, messages and workspaces, driven by tests/theme/agent.spec.ts. ?state= picks
// one of the gallery's agent-page-* states or a harness-only one (agentPageFixtureStates.ts); ?fail=1 makes a send
// and an upload fail, for the error paths.
//
// THIS IS A SERVER COMPONENT, composed exactly as app/agent/page.tsx is: AppShell, the header, the test-data badge
// and the page's props are built on the server, and AgentPageView, AgentChat and StartConversation are the client
// components the real page renders, given the same plain data (built by agentPageFixtureData.ts, a plain module).
// The stubs are a client provider (./AgentHarnessStubs.tsx), never function props from here. Nothing here reads or
// writes a database or calls a model.
export default async function AgentHarnessPage({ searchParams }: { searchParams: Promise<{ state?: string; fail?: string }> }) {
  const { state = "agent-page-conversation", fail } = await searchParams;
  if (!isAgentHarnessState(state)) notFound();
  const page = agentPageProps(state);
  return (
    <AgentHarnessStubs fail={fail === "1"}>
      <AppShell height="fill" className="agent-page-frame" header={<AppHeader current="agent" email="sam@example.com" isAdmin />}>
        <AgentPageView badge={<TestDataBadge admin clock={page.clock} />} threads={page.threads} currentId={page.currentId} notFound={false} activity={ACTIVITY}>
          {page.open ? (
            <AgentChat
              key={page.threadId}
              threadId={page.threadId}
              title={page.title}
              initialMessages={page.messages}
              notice={null}
              workspace={page.workspace}
              approvalsEnabled={page.approvalsEnabled}
              hasProfile
              fixture={page.fixture}
            />
          ) : (
            <StartConversation hasProfile />
          )}
        </AgentPageView>
      </AppShell>
    </AgentHarnessStubs>
  );
}
