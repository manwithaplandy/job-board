// A stored workspace as the pane gets it (spec 10 S8.1; plan Task 3.5): each native element drawn
// from the one live read, each view element from its own row. Split out of host.ts (plan Task 3.9)
// so the gallery fixtures and the sandbox harness build their workspaces by the page's own path.
// Pure: no database. The server reader (host.ts) does the reads and hands the results in; host.ts
// is imported for types only.
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import type { WorkspacePayload } from "@/lib/agent/workspace/schema";
import { LIVE_DOC_LIMITS, type LiveDocumentPayload } from "@/lib/agent/workspace/liveDocument";
import type { BlockRows } from "@/components/agent/blocks/types";
import type { HostWorkspace, HostWorkspaceElement, HostWorkspaceTab } from "./host";
import { hostNativeElement, isNativeElement, metricIndexOf, workspaceMetricSpecs } from "./native";

/** A view element's row, ready to show: its surface, and the ids of the earlier rows of its chain. */
export interface StoredView {
  surface: HostSurface;
  earlierIds?: readonly string[];
}

/** A live document element's row, ready to show: its parsed payload and earlier revision ids. */
export interface StoredLiveDocument {
  document: LiveDocumentPayload;
  earlierIds?: readonly string[];
}

/** What an element whose row is missing, foreign or of the wrong kind shows: the empty fallback, degraded. */
export function missingViewSurface(id: string, threadId: string, createdAt: string): HostSurface {
  return {
    id,
    threadId,
    supersedes: null,
    rerenderOf: null,
    createdAt,
    variant: 1,
    view: { kind: "blocks" },
    payload: fallbackSurface(emptyGathered()),
    gathered: emptyGathered(),
    rows: {},
    degraded: true,
    outcome: "fallback",
  };
}

export interface StoredWorkspaceParts {
  /** The head row: its id, thread, creation time and parsed payload. */
  head: { id: string; threadId: string; createdAt: string; payload: WorkspacePayload };
  /** The row a view element shows, or null when it may not show one (missing, foreign, a workspace row, a code view that is not variant 3). */
  view: (type: "CodeView" | "LegacyView", surfaceId: string) => StoredView | null;
  /** The row a live document element shows, or null when missing/unreadable. */
  document?: (surfaceId: string) => StoredLiveDocument | null;
  /** The native elements' live data: their jobs and reviews, their metric definitions run now, in workspaceMetricSpecs order. */
  gathered: GatheredData;
  /** The rows the native elements bind to (packages, the catalog clock, gone jobs, failed metrics, stale evidence, shortlist states). */
  rows: BlockRows;
  codeViewsEnabled: boolean;
}

/** The stored head ready for the pane. */
export function assembleStoredWorkspace(p: StoredWorkspaceParts): HostWorkspace {
  const metricIndex = metricIndexOf(workspaceMetricSpecs(p.head.payload));
  const tabOfSurface: Record<string, string> = {};
  const tabs = p.head.payload.tabs.map((t): HostWorkspaceTab => {
    const elements = t.elements.map((e): HostWorkspaceElement => {
      if (isNativeElement(e)) return hostNativeElement(e, metricIndex);
      if (e.type === "LiveDocument") {
        const stored = p.document?.(e.surfaceId) ?? null;
        tabOfSurface[e.surfaceId] = t.id;
        for (const earlier of stored?.earlierIds ?? []) tabOfSurface[earlier] = t.id;
        return {
          id: e.id,
          kind: "document",
          type: "LiveDocument",
          title: stored?.document.title ?? e.title,
          surfaceId: e.surfaceId,
          earlierIds: stored?.earlierIds?.slice(0, LIVE_DOC_LIMITS.versionsMax) ?? [],
          document: stored?.document ?? null,
        };
      }
      const view = p.view(e.type, e.surfaceId);
      if (view) {
        tabOfSurface[view.surface.id] = t.id;
        for (const earlier of view.earlierIds ?? []) tabOfSurface[earlier] = t.id;
      }
      const surface = view?.surface ?? missingViewSurface(e.surfaceId, p.head.threadId, p.head.createdAt);
      return { id: e.id, kind: "stored", type: e.type, title: e.title, surface };
    });
    return { id: t.id, label: t.label, ...(t.state ? { state: t.state } : {}), elements };
  });
  return {
    surfaceId: p.head.id,
    rev: p.head.payload.rev,
    focusTabId: p.head.payload.focusTabId,
    tabs,
    gathered: p.gathered,
    rows: p.rows,
    codeViewsEnabled: p.codeViewsEnabled,
    tabOfSurface,
  };
}
