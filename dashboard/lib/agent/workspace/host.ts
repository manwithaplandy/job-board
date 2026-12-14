// The workspace the agent page's pane shows (spec 10). The thread's stored head when it has one
// (Task 3.4, S6.2); else its legacy surface chains projected, one tab per chain, so an old
// conversation keeps every view it had (S6.3). The reader is server-side; the pane gets the
// result through a server action.
import { withUserSql } from "@/lib/db";
import { catalogNow } from "@/lib/catalogClock";
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import {
  hydrateSurfacesWith,
  loadPackageRows,
  loadThreadSurfaces,
  toHostSurface,
  type HostOptions,
  type HostSurface,
} from "@/lib/agent/surfaces/host";
import { listReferencedRowsTx, type ReferencedRows, type StoredSurface } from "@/lib/agent/surfaces/store";
import type { WorkspacePayload } from "@/lib/agent/workspace/schema";
import { parseLiveDocumentPayload, type LiveDocumentPayload } from "@/lib/agent/workspace/liveDocument";
import { readWorkspaceHead, readWorkspaceHeadCreatedAt } from "@/lib/agent/workspace/store";
import type { LiveData } from "@/lib/agent/workspace/liveData";
import { bindingsOfWorkspace, isNativeElement, staleEvidenceElements, type HostNativeElement } from "./native";
import { assembleStoredWorkspace } from "./assemble";
import { projectLegacyWorkspace } from "./legacy";
import type { BlockRows } from "@/components/agent/blocks/types";

export interface HostLiveDocumentElement {
  id: string;
  kind: "document";
  type: "LiveDocument";
  title: string;
  surfaceId: string;
  /** Recent revisions of this surface, for distinguishing edits from reused document ids. */
  earlierIds?: readonly string[];
  document: LiveDocumentPayload | null;
}

export type HostWorkspaceElement =
  | {
      id: string;
      kind: "stored";
      type: "CodeView" | "LegacyView";
      title: string;
      surface: HostSurface;
    }
  | HostLiveDocumentElement
  | HostNativeElement;

export interface HostWorkspaceTab {
  id: string;
  label: string;
  state?: ReactiveSurfaceState;
  elements: HostWorkspaceElement[];
}

export interface HostWorkspace {
  /** The stored head's row id; null for a projection. */
  surfaceId: string | null;
  /** 0 for a projection. */
  rev: number;
  focusTabId: string | null;
  tabs: HostWorkspaceTab[];
  /**
   * The live data the native elements draw from (Task 3.5): their jobs and reviews, their metric
   * definitions run now (`gathered.metrics`, which the sections' metric refs index), the profile,
   * and the user's current lists. emptyGathered() with no native element.
   */
  gathered: GatheredData;
  /** The rows the native elements bind to, as loadBlockRows loads a view's; {} with no native element. */
  rows: BlockRows;
  codeViewsEnabled: boolean;
  /** Surface row id to tab id, for every row of every chain shown. Receipts of old present parts use it. */
  tabOfSurface: Record<string, string>;
}

export { LEGACY_TAB_PREFIX, legacyTabId, legacyTabLabel, projectLegacyWorkspace } from "./legacy";

/** The thread's workspace for the caller: the stored head, else the projection of its legacy chains. */
export async function loadThreadWorkspace(userId: string, threadId: string, options: HostOptions): Promise<HostWorkspace | null> {
  // A thread whose workspace rows no longer parse throws (WorkspaceUnreadableError): the page shows
  // the load failure, never the legacy projection in their place (final review I2).
  const stored = await withUserSql(userId, async (tx) => {
    const head = await readWorkspaceHead(tx, userId, threadId);
    if (head === null) return null;
    return {
      head: { ...head, createdAt: await readWorkspaceHeadCreatedAt(tx, userId, threadId, head.id) },
      refs: await listReferencedRowsTx(tx, userId, threadId, viewSurfaceIds(head.payload)),
    };
  });
  if (stored !== null) return hostStoredWorkspace(userId, threadId, stored.head, stored.refs, options);
  const chains = await loadThreadSurfaces(userId, threadId, options);
  return projectLegacyWorkspace(chains, { codeViewsEnabled: options.variant3Enabled });
}

function viewSurfaceIds(payload: WorkspacePayload): string[] {
  return payload.tabs.flatMap((t) =>
    t.elements.flatMap((e) => (e.type === "CodeView" || e.type === "LegacyView" || e.type === "LiveDocument" ? [e.surfaceId] : [])),
  );
}

/** A workspace row (variant 1, payload version 3) or live document row (version 4) is never a view an element can show. */
function isWorkspaceRow(row: StoredSurface): boolean {
  return row.variant === 1 && (String(row.payload.version) === "3" || String(row.payload.version) === "4");
}

/**
 * The rows a workspace's native elements bind to (Task 3.5), as loadBlockRows loads a view's:
 * packages and question schemas for the ApplicationWorkspace jobs, the catalog clock for a funnel,
 * and the live read's gone jobs, failed metrics, stale evidence (by element id) and shortlist states.
 */
async function nativeRows(userId: string, payload: WorkspacePayload, live: LiveData): Promise<BlockRows> {
  const natives = payload.tabs.flatMap((t) => t.elements.filter(isNativeElement));
  const prepJobIds = [...new Set(natives.flatMap((e) => (e.type === "ApplicationWorkspace" ? [e.jobId] : [])))];
  const rows: BlockRows = {
    missingJobs: live.missingJobIds,
    metricErrors: live.failedMetricRefs,
    staleEvidenceElements: staleEvidenceElements(payload, live.gathered.reviews),
    shortlistStates: live.shortlistStates,
  };
  const reads: Promise<void>[] = [];
  if (prepJobIds.length > 0) {
    reads.push(
      loadPackageRows(userId, prepJobIds).then(
        (r) => {
          rows.packages = r.packages;
          rows.questions = r.questions;
        },
        (e) => console.error("workspace host: package rows read failed", e),
      ),
    );
  }
  if (natives.some((e) => e.type === "FunnelDiagnostic")) {
    reads.push(catalogNow().then((c) => void (rows.now = c.now.toISOString())));
  }
  await Promise.all(reads);
  return rows;
}

/**
 * The stored head ready for the pane. Every referenced row and the native elements are drawn from
 * one live read (one loadLiveData call), as the projection is. A view's row is read for what its
 * own record names; the native elements for what they name and the user's current lists.
 */
async function hostStoredWorkspace(
  userId: string,
  threadId: string,
  head: { id: string; createdAt: string; payload: WorkspacePayload },
  refs: ReferencedRows,
  options: HostOptions,
): Promise<HostWorkspace> {
  const rowOf = new Map(refs.rows.map((r) => [r.id, r]));
  const usable = (type: "CodeView" | "LegacyView", id: string): StoredSurface | null => {
    const row = rowOf.get(id);
    if (row === undefined || isWorkspaceRow(row)) return null;
    return type === "CodeView" && row.variant !== 3 ? null : row;
  };
  const shown: StoredSurface[] = [];
  for (const t of head.payload.tabs) {
    for (const e of t.elements) {
      if (e.type !== "CodeView" && e.type !== "LegacyView") continue;
      const row = usable(e.type, e.surfaceId);
      if (row && !shown.includes(row)) shown.push(row);
    }
  }
  const nativeBindings = head.payload.tabs.some((t) => t.elements.some(isNativeElement)) ? bindingsOfWorkspace(head.payload) : null;
  const hydrated = await hydrateSurfacesWith(userId, shown, nativeBindings ? [nativeBindings] : []);
  const live = hydrated.surfaces;
  const nativeLive = hydrated.extra[0] ?? null;
  const [surfaces, rows] = await Promise.all([
    Promise.all(shown.map((row, i) => toHostSurface(userId, row, options, live[i]))),
    nativeLive ? nativeRows(userId, head.payload, nativeLive) : Promise.resolve<BlockRows>({}),
  ]);
  const surfaceOf = new Map(shown.map((row, i) => [row.id, surfaces[i]]));
  return assembleStoredWorkspace({
    head: { id: head.id, threadId, createdAt: head.createdAt, payload: head.payload },
    view: (type, surfaceId) => {
      const row = usable(type, surfaceId);
      const surface = row ? surfaceOf.get(row.id) : undefined;
      return row && surface ? { surface, earlierIds: refs.earlierIds[row.id] ?? [] } : null;
    },
    document: (surfaceId) => {
      const row = rowOf.get(surfaceId);
      if (row === undefined || row.variant !== 1) return null;
      const doc = parseLiveDocumentPayload(row.payload);
      return doc ? { document: doc, earlierIds: refs.earlierIds[row.id] ?? [] } : null;
    },
    gathered: nativeLive ? nativeLive.gathered : emptyGathered(),
    rows,
    codeViewsEnabled: options.variant3Enabled,
  });
}
