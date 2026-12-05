// The workspace the agent page's pane shows (spec 10). In this stage there is no stored
// workspace: a thread's legacy surface chains are projected, one tab per chain, so an old
// conversation keeps every view it had (S6.3). The reader is server-side; the pane gets the
// result through a server action.
import type { GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { loadThreadSurfaces, type HostOptions, type HostSurface } from "@/lib/agent/surfaces/host";
import { projectLegacyWorkspace } from "./legacy";
import type { BlockRows } from "@/components/agent/blocks/types";

export type HostWorkspaceElement = {
  id: string;
  kind: "stored";
  type: "CodeView" | "LegacyView";
  title: string;
  surface: HostSurface;
};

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
  /** For native elements (Task 3.5); emptyGathered() until then. */
  gathered: GatheredData;
  rows: BlockRows;
  codeViewsEnabled: boolean;
  /** Surface row id to tab id, for every row of every chain shown. Receipts of old present parts use it. */
  tabOfSurface: Record<string, string>;
}

export { LEGACY_TAB_PREFIX, legacyTabId, legacyTabLabel, projectLegacyWorkspace } from "./legacy";

/** The thread's workspace for the caller: in this stage, the projection of its legacy chains. */
export async function loadThreadWorkspace(userId: string, threadId: string, options: HostOptions): Promise<HostWorkspace | null> {
  const chains = await loadThreadSurfaces(userId, threadId, options);
  return projectLegacyWorkspace(chains, { codeViewsEnabled: options.variant3Enabled });
}
