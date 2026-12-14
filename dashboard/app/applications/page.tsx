import type { Metadata } from "next";
import { requireUserId, getUserClaims } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { listAgentMarkers } from "@/lib/workspaces/agentMarkers";
import { listApplications } from "@/lib/workspaces/applications";
import { AppShell } from "@/components/shell/AppShell";
import { AppHeader } from "@/components/shell/AppHeader";
import { WorkspaceScreen } from "@/components/workspaces/WorkspaceParts";
import { TrackerBoard } from "@/components/workspaces/TrackerBoard";
import { readActivity } from "@/lib/workspaces/activity";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Applications · Rolefit" };

// The application tracker (plan Task 1.6). Every read is the signed-in user's, under
// RLS, and the render writes nothing; moves, notes and dates go through the tracker's
// server actions from the client rows.

export default async function ApplicationsPage() {
  const userId = await requireUserId();
  const claims = await getUserClaims();
  const email = claims?.email ?? null;

  const [rows, markers, activity] = await Promise.all([
    listApplications(userId),
    listAgentMarkers(userId, "application.set_stage"),
    readActivity(userId),
  ]);

  return (
    <AppShell header={<AppHeader current="applications" email={email} isAdmin={isAdmin(claims)} />}>
      <WorkspaceScreen page="applications" activity={activity}>
        <TrackerBoard rows={rows} markers={markers} />
      </WorkspaceScreen>
    </AppShell>
  );
}
