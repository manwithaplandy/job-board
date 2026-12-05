// The workspace the agent page's pane shows (spec 10). In this stage there is no stored
// workspace: a thread's legacy surface chains are projected, one tab per chain, so an old
// conversation keeps every view it had (S6.3). The reader is server-side; the pane gets the
// result through a server action.
import { emptyGathered, type GatheredData } from "@/lib/agent/gathered";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { loadThreadSurfaces, type HostChain, type HostOptions, type HostSurface } from "@/lib/agent/surfaces/host";
import { WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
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

export const LEGACY_TAB_PREFIX = "v-";

/** "v-" plus the chain id without hyphens: 34 characters, so the element id (`-view` added) is 39. */
export function legacyTabId(chainId: string): string {
  return LEGACY_TAB_PREFIX + chainId.replaceAll("-", "").toLowerCase();
}

/** The title cut to the label limit with an ellipsis, or "View <n>" (n is one-based) when there is none. */
export function legacyTabLabel(title: string | null, index: number): string {
  const text = title?.trim();
  if (!text) return `View ${index + 1}`;
  const chars = Array.from(text);
  const max = WORKSPACE_LIMITS.labelMax;
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** One tab per chain, oldest first, focused on the newest. Null when there are no chains. */
export function projectLegacyWorkspace(chains: HostChain[], opts: { codeViewsEnabled: boolean }): HostWorkspace | null {
  if (chains.length === 0) return null;
  const tabOfSurface: Record<string, string> = {};
  const tabs = chains.map((chain, index): HostWorkspaceTab => {
    const id = legacyTabId(chain.chainId);
    const title = chain.surface.payload.title ?? null;
    for (const memberId of chain.memberIds) tabOfSurface[memberId] = id;
    tabOfSurface[chain.surface.id] = id;
    for (const r of chain.rerenders ?? []) tabOfSurface[r.id] = id;
    const label = legacyTabLabel(title, index);
    const view = chain.surface.view;
    return {
      id,
      label,
      ...(view.kind === "reactive" && view.reactive.state ? { state: view.reactive.state } : {}),
      elements: [{ id: `${id}-view`, kind: "stored", type: "LegacyView", title: title ?? label, surface: chain.surface }],
    };
  });
  return {
    surfaceId: null,
    rev: 0,
    focusTabId: tabs[tabs.length - 1]?.id ?? null,
    tabs,
    gathered: emptyGathered(),
    rows: {},
    codeViewsEnabled: opts.codeViewsEnabled,
    tabOfSurface,
  };
}

/** The thread's workspace for the caller: in this stage, the projection of its legacy chains. */
export async function loadThreadWorkspace(userId: string, threadId: string, options: HostOptions): Promise<HostWorkspace | null> {
  const chains = await loadThreadSurfaces(userId, threadId, options);
  return projectLegacyWorkspace(chains, { codeViewsEnabled: options.variant3Enabled });
}
