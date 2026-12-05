// What changed between two workspaces, by ids (spec 10 S11). A stored element counts as changed
// when its surface id differs; a tab when its label, its element order or any element changed.
import type { HostWorkspace, HostWorkspaceTab } from "@/lib/agent/workspace/host";

export interface WorkspaceDiff {
  addedTabIds: string[];
  changedTabIds: string[];
  /** Elements that are new or whose surface changed, including every element of an added tab. */
  changedElementIds: string[];
  removedTabIds: string[];
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

export function diffWorkspace(prev: HostWorkspace | null, next: HostWorkspace | null): WorkspaceDiff {
  const prevTabs = new Map<string, HostWorkspaceTab>((prev?.tabs ?? []).map((t) => [t.id, t]));
  const nextTabs = next?.tabs ?? [];
  const nextIds = new Set(nextTabs.map((t) => t.id));
  const diff: WorkspaceDiff = { addedTabIds: [], changedTabIds: [], changedElementIds: [], removedTabIds: [] };

  for (const tab of nextTabs) {
    const before = prevTabs.get(tab.id);
    if (!before) {
      diff.addedTabIds.push(tab.id);
      diff.changedElementIds.push(...tab.elements.map((e) => e.id));
      continue;
    }
    const beforeSurface = new Map(before.elements.map((e) => [e.id, e.surface.id]));
    const changed = tab.elements.filter((e) => beforeSurface.get(e.id) !== e.surface.id).map((e) => e.id);
    diff.changedElementIds.push(...changed);
    const orderChanged = !sameOrder(
      before.elements.map((e) => e.id),
      tab.elements.map((e) => e.id),
    );
    if (before.label !== tab.label || orderChanged || changed.length > 0) diff.changedTabIds.push(tab.id);
  }
  for (const id of prevTabs.keys()) if (!nextIds.has(id)) diff.removedTabIds.push(id);
  return diff;
}
