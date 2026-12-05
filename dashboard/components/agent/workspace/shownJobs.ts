// Which jobs a workspace shows (spec 10 S8.2): the prep tracker reloads the workspace only for a
// generation on one of these. In this stage every element is a stored view with a HostSurface, so a
// job is shown when its surface's live data names it: its gathered jobs, reviews, shortlist rows and
// applications, and its package rows. Stage 3 adds native elements here.
import type { GatheredData } from "@/lib/agent/gathered";
import type { BlockRows } from "@/components/agent/blocks/types";
import type { HostWorkspace } from "@/lib/agent/workspace/host";

// Total over a record that slipped past the server parse (a null field must not take the page down).
const keysOf = (v: object | null | undefined): string[] => (v && typeof v === "object" ? Object.keys(v) : []);
const jobIdsOf = (rows: readonly { jobId: string }[] | null | undefined): string[] => (Array.isArray(rows) ? rows.map((r) => r.jobId) : []);

function addFrom(ids: Set<string>, gathered: GatheredData, rows: BlockRows): void {
  for (const id of [
    ...keysOf(gathered.jobs),
    ...keysOf(gathered.reviews),
    ...jobIdsOf(gathered.shortlist),
    ...jobIdsOf(gathered.applications),
    ...keysOf(rows.packages),
  ]) {
    ids.add(id);
  }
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
