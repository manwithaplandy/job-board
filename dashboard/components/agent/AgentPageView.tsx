"use client";

import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/SystemStates";
import { ThreadList, type ThreadSummary } from "@/components/agent/ThreadList";
import { ActivityPanel } from "@/components/workspaces/ActivityPanel";
import type { ActivityItem } from "@/lib/workspaces/activity";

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
  // null = auto (expanded inline, auto-collapsed to the 56px rail while the conversation has
  // data-workspace-open, by the agent.css rail rules);
  // true/false = explicit user toggle.
  const [sidebarPref, setSidebarPref] = useState<boolean | null>(null);
  const collapsed = sidebarPref === true;
  const pinned = sidebarPref === false;
  const footer =
    badge || (activity && activity.length > 0) ? (
      <>
        {badge}
        <ActivityPanel items={activity} />
      </>
    ) : null;

  return (
    <main className="rf-agent-shell">
      <ThreadList
        threads={threads}
        currentId={currentId}
        collapsed={collapsed}
        pinned={pinned}
        onToggleCollapse={() => setSidebarPref((prev) => (prev === true ? false : true))}
        footer={footer}
      />
      <div className="rf-agent-main">
        {notFound && <Alert tone="warning">This conversation was not found. Pick one from the list or start a new one.</Alert>}
        {children}
      </div>
    </main>
  );
}
