// The projection of a thread's legacy surface chains into a workspace (spec 10 S6.3): one tab per
// chain. Pure, with no database import, so client code (the gallery fixtures) can build a
// workspace too; host.ts re-exports it beside the server-side reader.
import { emptyGathered } from "@/lib/agent/gathered";
import type { HostChain } from "@/lib/agent/surfaces/host";
import { surfaceTitle } from "@/lib/agent/surfaces/surfaceTitle";
import type { ReactiveSurfaceState } from "@/lib/agent/surfaces/native/schema";
import { VIEW_TITLE_MAX, WORKSPACE_LIMITS } from "@/lib/agent/workspace/limits";
import type { WorkspacePayload, WorkspaceTab } from "@/lib/agent/workspace/schema";
import { safeText } from "@/lib/agent/workspace/text";
import type { HostWorkspace, HostWorkspaceTab } from "./host";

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
    // The title the view frame shows, read from the parsed view (F3): for a reactive, tree or
    // sandbox view, `payload` is the blocks fallback and has none.
    const title = surfaceTitle(chain.surface);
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

/** One legacy chain as the first edit's base needs it: its id, its latest row and that row's title. */
export interface LegacyBaseChain {
  chainId: string;
  /** The chain's latest row: the LegacyView's surfaceId. */
  surfaceId: string;
  title: string | null;
  state?: ReactiveSurfaceState;
}

/**
 * The projection as a stored document (Task 3.4, S6.3): the base of the first edit on a thread that
 * has legacy chains and no workspace row. One tab per chain, oldest first, focused on the newest, ids
 * as `projectLegacyWorkspace` gives them. The title is cleaned (`safeText`: unsafe characters out, at
 * most VIEW_TITLE_MAX) so the element passes the stored schema; a title with nothing left is "View n".
 * Null when there are no chains.
 */
export function legacyBasePayload(chains: readonly LegacyBaseChain[]): Omit<WorkspacePayload, "rev"> | null {
  if (chains.length === 0) return null;
  const tabs = chains.map((chain, index): WorkspaceTab => {
    const id = legacyTabId(chain.chainId);
    const clean = chain.title === null ? "" : safeText(chain.title, VIEW_TITLE_MAX);
    const label = legacyTabLabel(clean === "" ? null : clean, index);
    return {
      id,
      label,
      ...(chain.state ? { state: chain.state } : {}),
      elements: [{ id: `${id}-view`, type: "LegacyView", title: clean === "" ? label : clean, surfaceId: chain.surfaceId }],
    };
  });
  return { variant: 1, version: 3, focusTabId: tabs[tabs.length - 1]?.id ?? null, tabs };
}
