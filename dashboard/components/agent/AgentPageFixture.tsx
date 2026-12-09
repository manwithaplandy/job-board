"use client";

import { AppShell } from "@/components/shell/AppShell";
import { AppHeader } from "@/components/shell/AppHeader";
import { AgentChat, StartConversation } from "./AgentChat";
import { AgentPageView } from "./AgentPageView";
import { agentPageProps } from "./agentPageFixtureData";
import type { AgentHarnessState } from "./agentPageFixtureStates";
import { TestDataBadge } from "./TestDataBadge";

// The gallery's agent page fixtures (ui-gallery/states/agent-page-*), drawn as one client component.
// Their data (threads, messages, workspaces) is in agentPageFixtureData.ts, a plain module, which the
// server-rendered agent harness (app/ui-gallery/agent) composes the same page from.
export {
  AGENT_PAGE_FIXTURE_PAYLOADS,
  CODE_CHART_FIXTURE_DOCUMENT,
  CODE_FIXTURE_DOCUMENT,
  agentPageFixtureMessages,
  agentPageFixtureWorkspace,
} from "./agentPageFixtureData";

export function AgentPageFixture({ state }: { state: AgentHarnessState }) {
  const page = agentPageProps(state);
  return (
    <AppShell height="fill" className="agent-page-frame" header={<AppHeader current="agent" email="sam@example.com" isAdmin />}>
      <AgentPageView badge={<TestDataBadge admin clock={page.clock} />} threads={page.threads} currentId={page.currentId} notFound={false} activity={[]}>
        {page.open ? (
          <AgentChat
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
  );
}
