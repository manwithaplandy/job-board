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
// one of the gallery's agent-page-* states or a harness-only one (agentPageFixtureStates.ts); ?fail=1 makes a send,
// an upload and a workspace reload fail, for the error paths; ?cutoff=1 cuts a sent turn off at its output limit;
// ?grows=1 makes a sent turn's reply long, arriving a paragraph at a time, and the turn's end bring a workspace.
// ?grows=workspace adds a tab in the middle of a longer stream.
//
// THIS IS A SERVER COMPONENT, composed exactly as app/page.tsx is: AppShell, the header, the test-data badge
// and the page's props are built on the server, and AgentPageView, AgentChat and StartConversation are the client
// components the real page renders, given the same plain data (built by agentPageFixtureData.ts, a plain module).
// The stubs are a client provider (./AgentHarnessStubs.tsx), never function props from here. Nothing here reads or
// writes a database or calls a model. The header leaves out the account menu: its Sign out is a form POST and its
// Invite a write, and no gallery state may make either.
export default async function AgentHarnessPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; fail?: string; cutoff?: string; grows?: string; t?: string; compare?: string }>;
}) {
  const { state = "agent-page-conversation", fail, cutoff, grows, t, compare } = await searchParams;
  if (!isAgentHarnessState(state)) notFound();
  const fixture = agentPageProps(state);
  // ?t= is a conversation the harness opened itself (a thread link, New conversation, the first Send on the empty
  // page): another fixture thread or a new one opens empty, as a conversation with no messages yet.
  const other = t !== undefined && t !== fixture.threadId ? t : null;
  const known = other === null ? undefined : fixture.threads.find((thread) => thread.id === other);
  const page =
    other === null
      ? fixture
      : {
          ...fixture,
          open: true,
          threadId: other,
          title: known?.title ?? "New conversation",
          threads: known ? fixture.threads : [{ id: other, title: "New conversation" }, ...fixture.threads],
          currentId: other,
          messages: [],
          workspace: undefined,
          fixture: undefined,
          approvalsEnabled: false,
        };
  const pair = compare?.split(",");
  const compared = other !== null && pair?.length === 2 && pair[0] !== pair[1] ? ([pair[0], pair[1]] as const) : null;
  return (
    <AgentHarnessStubs
      state={state}
      fail={fail === "1"}
      cutoff={cutoff === "1"}
      grows={
        grows === "1"
          ? { when: "finish", load: agentPageProps("agent-page-workspace-one").workspace }
          : grows === "workspace"
            ? { when: "workspace", load: agentPageProps("agent-page-workspace-tabs").workspace }
            : undefined
      }
      workspace={page.workspace}
    >
      <AppShell height="fill" className="agent-page-frame" header={<AppHeader current="agent" email="sam@example.com" isAdmin showAccount={false} />}>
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
              compare={compared}
            />
          ) : (
            <StartConversation hasProfile />
          )}
        </AgentPageView>
      </AppShell>
    </AgentHarnessStubs>
  );
}
