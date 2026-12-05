// The projected workspace (Task 1.2): legacy chains become tabs, oldest first.
import { expect, test } from "vitest";
import { emptyGathered } from "@/lib/agent/gathered";
import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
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
