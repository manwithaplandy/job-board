// The projected workspace (Task 1.2): legacy chains become tabs, oldest first.
import { expect, test } from "vitest";
import { emptyGathered } from "@/lib/agent/gathered";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfacePayload } from "@/lib/agent/surfaces/native/schema";
import { surfaceTitle } from "@/lib/agent/surfaces/surfaceTitle";
import type { SurfacePayloadV2 } from "@/lib/agent/surfaces/v2/tree";
import { SLUG_RE } from "@/lib/agent/workspace/limits";
import { legacyTabId, legacyTabLabel, projectLegacyWorkspace } from "@/lib/agent/workspace/host";

const THREAD = "22222222-2222-4222-8222-222222222222";
const ID = (n: number) => `00000000-0000-4000-8000-0000000000b${n}`;

function surface(id: string, extra: Partial<HostSurface> = {}): HostSurface {
  return {
    id,
    threadId: THREAD,
    supersedes: null,
    rerenderOf: null,
    createdAt: "2026-11-25T10:00:00.000Z",
    variant: 1,
    view: { kind: "blocks" },
    payload: { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Hi." }] },
    gathered: emptyGathered(),
    rows: {},
    degraded: false,
    outcome: "valid",
    ...extra,
  };
}

function chain(chainId: string, memberIds: string[] = [chainId], extra: Partial<HostSurface> = {}): HostChain {
  return { chainId, memberIds, surface: surface(memberIds[memberIds.length - 1] ?? chainId, extra) };
}

test("a long title is cut to 40 characters with an ellipsis; no title is View n", () => {
  const label = legacyTabLabel("A".repeat(60), 0);
  expect(label).toHaveLength(40);
  expect(label.endsWith("…")).toBe(true);
  expect(legacyTabLabel("Short", 0)).toBe("Short");
  expect(legacyTabLabel(null, 2)).toBe("View 3");
});

test("a tab id is a slug, and ids that share a prefix stay distinct", () => {
  expect(legacyTabId(ID(1))).toMatch(SLUG_RE);
  const a = legacyTabId(ID(1));
  const b = legacyTabId(ID(2));
  expect(a).not.toBe(b);
  expect(a).toHaveLength(34);
  for (const tab of [a, b]) expect(`${tab}-view`).toMatch(SLUG_RE);
});

test("three chains project to three tabs, oldest first, focused on the newest", () => {
  const ws = projectLegacyWorkspace([chain(ID(1)), chain(ID(2), [ID(2), ID(4)]), chain(ID(3))], { codeViewsEnabled: true });
  expect(ws).not.toBeNull();
  expect(ws?.tabs.map((t) => t.id)).toEqual([legacyTabId(ID(1)), legacyTabId(ID(2)), legacyTabId(ID(3))]);
  expect(ws?.focusTabId).toBe(legacyTabId(ID(3)));
  expect(ws?.tabs[1]?.elements).toMatchObject([{ id: `${legacyTabId(ID(2))}-view`, kind: "stored", type: "LegacyView" }]);
  expect(ws?.tabOfSurface[ID(2)]).toBe(legacyTabId(ID(2)));
  expect(ws?.tabOfSurface[ID(4)]).toBe(legacyTabId(ID(2)));
  expect(ws).toMatchObject({ surfaceId: null, rev: 0, rows: {}, codeViewsEnabled: true });
  expect(ws?.gathered).toEqual(emptyGathered());
});

test("a degraded surface still projects", () => {
  const ws = projectLegacyWorkspace([chain(ID(1), [ID(1)], { degraded: true })], { codeViewsEnabled: false });
  expect(ws?.tabs).toHaveLength(1);
  expect(ws?.tabs[0]?.elements[0]?.surface.degraded).toBe(true);
});

test("no chains is null", () => {
  expect(projectLegacyWorkspace([], { codeViewsEnabled: true })).toBeNull();
});

// Stage 1 fix F3 (spec 10 S6.3): a tab is labelled with the title its view frame shows. For a
// reactive, tree or sandbox view that title is in the parsed view, not in `payload` (which holds
// the blocks fallback, built without a title).
test("reactive, tree, sandbox and blocks views project to tabs labelled with their real titles", () => {
  const fallback = { variant: 1 as const, blocks: [{ type: "Callout" as const, tone: "info" as const, text: "Fallback." }] };
  const reactive = { variant: 1, version: 2, title: "Compare offers", sections: [] } as unknown as ReactiveSurfacePayload;
  const tree = { variant: 2, title: "Pipeline tree", root: { type: "Stack", children: [] } } as unknown as SurfacePayloadV2;
  const ws = projectLegacyWorkspace(
    [
      chain(ID(1), [ID(1)], { view: { kind: "reactive", reactive }, payload: fallback }),
      chain(ID(2), [ID(2)], { variant: 2, view: { kind: "tree", tree }, payload: fallback }),
      chain(ID(3), [ID(3)], { variant: 3, view: { kind: "sandbox", document: { variant: 3, title: "Career map", html: "<p>Hi</p>" } }, payload: fallback }),
      chain(ID(4), [ID(4)], { payload: { ...fallback, title: "Top matches" } }),
    ],
    { codeViewsEnabled: true },
  );
  expect(ws?.tabs.map((t) => t.label)).toEqual(["Compare offers", "Pipeline tree", "Career map", "Top matches"]);
  expect(ws?.tabs.map((t) => t.elements[0]?.title)).toEqual(["Compare offers", "Pipeline tree", "Career map", "Top matches"]);
  // The heading the frame draws is the same title.
  for (const tab of ws?.tabs ?? []) expect(surfaceTitle(tab.elements[0]!.surface)).toBe(tab.label);
});

test("a view with no title anywhere is still View n", () => {
  const reactive = { variant: 1, version: 2, sections: [] } as unknown as ReactiveSurfacePayload;
  const ws = projectLegacyWorkspace([chain(ID(1)), chain(ID(2), [ID(2)], { view: { kind: "reactive", reactive } })], { codeViewsEnabled: true });
  expect(ws?.tabs.map((t) => t.label)).toEqual(["View 1", "View 2"]);
  expect(ws?.tabs.map((t) => surfaceTitle(t.elements[0]!.surface))).toEqual([null, null]);
});
