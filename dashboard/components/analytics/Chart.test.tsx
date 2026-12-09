// @vitest-environment jsdom
import { cloneElement, isValidElement, type ReactElement } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// recharts' ResponsiveContainer measures its parent, which jsdom does not lay out: give it a size.
vi.mock("recharts", async (original) => ({
  ...(await original<typeof import("recharts")>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    isValidElement(children) ? cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 600, height: 240 }) : null,
}));

import { BarsCard, LinesCard } from "./Chart";

afterEach(cleanup);

const SIX = [
  { key: "a", name: "Alpha", color: "var(--c-1)" },
  { key: "b", name: "Bravo", color: "var(--c-2)" },
  { key: "c", name: "Charlie", color: "var(--c-3)" },
  { key: "d", name: "Delta", color: "var(--c-4)" },
  { key: "e", name: "Echo", color: "var(--c-5)" },
  { key: "f", name: "Foxtrot", color: "var(--c-6)" },
];
const DATA = [
  { day: "2026-07-01", a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 },
  { day: "2026-07-02", a: 2, b: 3, c: 4, d: 5, e: 6, f: 7 },
  { day: "2026-07-03", a: 3, b: 4, c: 5, d: 6, e: 7, f: 8 },
];

describe("the charts' series colours", () => {
  test("six bar series draw in six distinct fills", () => {
    const { container } = render(<BarsCard title="Six bars" data={DATA} xKey="day" bars={SIX} />);
    const fills = new Set([...container.querySelectorAll("svg path[fill]")].map((el) => el.getAttribute("fill")).filter((fill) => fill?.startsWith("var(")));
    expect([...fills].sort()).toEqual(SIX.map((s) => s.color).sort());
  });

  test("six line series draw in six distinct strokes", () => {
    const { container } = render(<LinesCard title="Six lines" data={DATA} xKey="day" lines={SIX} />);
    const strokes = new Set([...container.querySelectorAll("svg path[stroke]")].map((el) => el.getAttribute("stroke")).filter((stroke) => stroke?.startsWith("var(--c-")));
    expect([...strokes].sort()).toEqual(SIX.map((s) => s.color).sort());
  });

  test("the legend names every series, in the order they were defined", () => {
    render(<BarsCard title="Six bars" data={DATA} xKey="day" bars={SIX} />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(SIX.map((s) => s.name));
  });

  test("each chart has a text alternative naming it", () => {
    render(<><BarsCard title="Six bars" data={DATA} xKey="day" bars={SIX} /><LinesCard title="Six lines" data={DATA} xKey="day" lines={SIX} /></>);
    expect(screen.getByRole("img", { name: "Six bars — bar chart" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Six lines — line chart" })).toBeTruthy();
  });
});
