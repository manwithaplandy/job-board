// What changed between two workspaces, by ids (spec 10 S11). A stored element counts as changed
// when its surface id or its title differs (a rename, spec S7.1); a native element when its section or its metric definitions differ
// (plan Task 3.5); a tab when its label, its element order or any element changed.
import { canonicalJson } from "@/lib/agent/canonicalJson";
import type { HostWorkspace, HostWorkspaceElement, HostWorkspaceTab } from "@/lib/agent/workspace/host";

export interface WorkspaceDiff {
  addedTabIds: string[];
  changedTabIds: string[];
  /** Elements that are new or whose content changed, including every element of an added tab. */
  changedElementIds: string[];
  removedTabIds: string[];
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

const METRIC_REFS = ["stageMetricRef", "trendMetricRef", "responseRateMetricRef"] as const;

/**
 * What an element's content is, for comparing. A native section's metric refs are indexes into the
 * workspace's metric list, which move when another element's definition comes first, so each ref is
 * compared by which slot it fills and the definitions by value (in slot order, `metricSpecs`).
 */
function contentKey(e: HostWorkspaceElement): string {
  if (e.kind === "stored") return `stored:${JSON.stringify([e.surface.id, e.title])}`;
  if (e.kind === "document") return `doc:${JSON.stringify([e.surfaceId, e.title, e.document?.docRev ?? 0])}`;
  const section: Record<string, unknown> = { ...e.section };
  for (const ref of METRIC_REFS) if (section[ref] !== undefined) section[ref] = true;
  return `native:${JSON.stringify(canonicalJson({ section, metricSpecs: e.metricSpecs }))}`;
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
    const beforeContent = new Map(before.elements.map((e) => [e.id, contentKey(e)]));
    const changed = tab.elements.filter((e) => beforeContent.get(e.id) !== contentKey(e)).map((e) => e.id);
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
