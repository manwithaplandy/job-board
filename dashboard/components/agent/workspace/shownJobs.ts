// Which jobs a workspace shows (spec 10 S8.2): the prep tracker reloads the workspace only for a
// generation on one of these. In this stage every element is a stored view with a HostSurface, so a
// job is shown when its surface's live data names it: its gathered jobs, reviews, shortlist rows and
// applications, and its package rows. Stage 3 adds native elements here.
import type { GatheredData } from "@/lib/agent/gathered";
import type { BlockRows } from "@/components/agent/blocks/types";
import type { HostWorkspace } from "@/lib/agent/workspace/host";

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
    for (const element of tab.elements) addFrom(ids, element.surface.gathered, element.surface.rows);
  }
  return ids;
}
