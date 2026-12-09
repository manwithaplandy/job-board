// @vitest-environment jsdom
// Review Focus 2 (Task 10): variant 2 surfaces stored before the Astryx move must still render. Every hand-written
// variant 2 fixture (lib/agent/evals/fixtures/surfaces/v2-*.json, laid over its base recording's gathered data exactly
// as the replay list builds it) goes through the host's own parse and TreeRenderer: nothing throws, no node falls back
// to the placeholder (an unknown node, a bind that no longer resolves and a node past the depth cap all draw
// TREE_NA_TEXT), every node type the payload names is drawn, and its first heading is on screen as a heading.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildReplayList } from "@/lib/agent/evals/replay";
import { parseStoredSurface } from "@/lib/agent/surfaces/host";
import type { V2Node } from "@/lib/agent/surfaces/v2/tree";
import { TREE_NA_TEXT } from "./nodes";
import { TreeRenderer } from "./TreeRenderer";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const fixtures = buildReplayList({ matrix: null, matrixSource: null, injection: null }).filter((e) => /^fixture\/v2-[^/]+\.json$/.test(e.name));

/** Every node of a tree, depth first, in document order. */
function nodesOf(node: V2Node): V2Node[] {
  const kids: V2Node[] =
    "children" in node && Array.isArray(node.children) ? node.children : node.type === "Tabs" ? node.tabs.slice(0, 1).map((t) => t.child) : [];
  return [node, ...kids.flatMap(nodesOf)];
}

describe("stored variant 2 surfaces still render", () => {
  test("the list holds the hand-written variant 2 fixtures (so the cases below cannot pass by testing nothing)", () => {
    expect(fixtures.map((f) => f.name)).toEqual(["fixture/v2-compare.json", "fixture/v2-weekly.json"]);
  });

  test.each(fixtures)("$name", ({ surface }) => {
    const parsed = parseStoredSurface(surface, { variant3Enabled: false });
    expect(parsed.view.kind).toBe("tree");
    if (parsed.view.kind !== "tree") return;
    const tree = parsed.view.tree;
    const { container } = render(<TreeRenderer payload={tree} gathered={parsed.gathered} onIntent={vi.fn()} />);

    expect(screen.queryAllByText(TREE_NA_TEXT)).toEqual([]);
    const nodes = nodesOf(tree.root);
    const drawn = new Set([...container.querySelectorAll("[data-tree-node]")].map((el) => el.getAttribute("data-tree-node")));
    for (const type of new Set(nodes.map((n) => n.type))) expect(drawn, type).toContain(type);
    // Not just each type somewhere: one drawn node per stored node of every type (a node whose arm draws nothing is a gap).
    const count = (type: string) => [...container.querySelectorAll("[data-tree-node]")].filter((el) => el.getAttribute("data-tree-node") === type).length;
    const expected = new Map<string, number>();
    for (const n of nodes) expected.set(n.type, (expected.get(n.type) ?? 0) + 1);
    for (const [type, n] of expected) expect(count(type), `${type}: one drawn per stored node`).toBe(n);

    const firstHeading = nodes.find((n): n is Extract<V2Node, { type: "Heading" }> => n.type === "Heading");
    const headingText = firstHeading?.text ?? tree.title;
    expect(headingText).toBeTruthy();
    expect(screen.getAllByRole("heading", { name: headingText }).length).toBeGreaterThan(0);
  });
});
