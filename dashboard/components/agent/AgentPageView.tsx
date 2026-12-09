"use client";

import { createContext, useMemo, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/SystemStates";
import { ThreadList, type ThreadSummary } from "@/components/agent/ThreadList";
import { ActivityPanel } from "@/components/workspaces/ActivityPanel";
import "./agent-layout.css";
import type { ActivityItem } from "@/lib/workspaces/activity";

/**
 * What the conversation tells the shell around it (spec 10 S10.1, S10.2): whether its workspace
 * pane is shown, so the thread list collapses while it is. Null outside AgentPageView.
 */
export const AgentShellContext = createContext<{ setWorkspaceOpen(open: boolean): void } | null>(null);

/**
 * The agent workspace shell inside AppShell, shared by app/agent/page.tsx and
 * AgentPageFixture. On desktop (>= 900px) it fills 100vw × calc(100dvh - AppHeader)
 * with a flush-left collapsible sidebar and an edge-to-edge chat + workspace stage.
 */
export function AgentPageView({
  badge,
  threads,
  currentId,
  notFound,
  activity,
  children,
}: {
  /** The test-data badge (TestDataBadge), or null. */
  badge: ReactNode;
  threads: ThreadSummary[];
  currentId: string | null;
  /** A ?t= id that named no conversation of this user. */
  notFound: boolean;
  activity: ActivityItem[] | null;
  /** The conversation, the empty state or a notice. */
  children: ReactNode;
}) {
  // null = auto: collapsed while the conversation shows its workspace pane (the 56px rail from
  // 900px, the head row alone below it), open otherwise. true/false = the user's own toggle.
  const [sidebarPref, setSidebarPref] = useState<boolean | null>(null);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const collapsed = sidebarPref ?? workspaceOpen;
  const shell = useMemo(() => ({ setWorkspaceOpen }), []);
  const footer =
    badge || (activity && activity.length > 0) ? (
      <>
        {badge}
        <ActivityPanel items={activity} />
      </>
    ) : null;

  return (
    // Not a <main>: AppShell already renders the page's one main landmark around this.
    <div className="agent-shell" data-agent="shell">
      <ThreadList threads={threads} currentId={currentId} collapsed={collapsed} onToggleCollapse={() => setSidebarPref(!collapsed)} footer={footer} />
      <div className="agent-main">
        {notFound && <Alert tone="warning">This conversation was not found. Pick one from the list or start a new one.</Alert>}
        <AgentShellContext.Provider value={shell}>{children}</AgentShellContext.Provider>
      </div>
    </div>
  );
}
