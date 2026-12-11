// Which jobs a workspace shows (spec 10 S8.2): the prep tracker reloads the workspace only for a
// generation on one of these. A stored view shows a job when its surface's live data names it: its
// gathered jobs, reviews, shortlist rows and applications, and its package rows. A native element
// (plan Task 3.5) shows the jobs it names, and the workspace's own live data (the lists a funnel
// draws, the packages a prep tab reads) counts as shown.
import type { GatheredData } from "@/lib/agent/gathered";
import type { BlockRows } from "@/components/agent/blocks/types";
import type { HostWorkspace } from "@/lib/agent/workspace/host";
import { nativeSectionJobIds } from "@/lib/agent/workspace/native";

function addFrom(ids: Set<string>, gathered: GatheredData, rows: BlockRows): void {
  for (const id of Object.keys(gathered.jobs)) ids.add(id);
  for (const id of Object.keys(gathered.reviews)) ids.add(id);
  for (const row of gathered.shortlist) ids.add(row.jobId);
  for (const row of gathered.applications) ids.add(row.jobId);
  for (const id of Object.keys(rows.packages ?? {})) ids.add(id);
}

export function shownJobIds(workspace: HostWorkspace | null): ReadonlySet<string> {
  const ids = new Set<string>();
  if (!workspace) return ids;
  addFrom(ids, workspace.gathered, workspace.rows);
  for (const tab of workspace.tabs) {
    for (const element of tab.elements) {
      if (element.kind === "native") for (const id of nativeSectionJobIds(element.section)) ids.add(id);
      else if (element.kind === "document") {
        if (element.document?.jobId) ids.add(element.document.jobId);
      } else addFrom(ids, element.surface.gathered, element.surface.rows);
    }
  }
  return ids;
}
