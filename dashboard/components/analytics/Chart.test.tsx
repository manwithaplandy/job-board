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

// What the old charts (495bccc0) showed for the same data, which the new ones must keep: a series with no rows at all
// gets the "No data yet." empty state in place of the chart; rows whose values are all zero (a pipeline that has not run
// for the window is padded with zero days) draw the chart as before, with no message of its own (the page's note
// beside a card says what a flat zero means).
describe("the charts' empty state", () => {
  test("no rows: the empty state, no chart (bars and lines)", () => {
    render(<><BarsCard title="No bars" data={[]} xKey="day" bars={SIX} /><LinesCard title="No lines" data={[]} xKey="day" lines={SIX} /></>);
    expect(screen.getAllByText("No data yet.")).toHaveLength(2);
    expect(screen.queryByRole("img")).toBeNull();
  });

  test("its own words when the caller gives them", () => {
    render(<LinesCard title="No lines" data={[]} xKey="day" lines={SIX} empty="Nothing ran in this window." />);
    expect(screen.getByText("Nothing ran in this window.")).toBeTruthy();
  });

  test("rows of zeros: the chart is drawn, as before, with no empty state", () => {
    const zeros = DATA.map((row) => ({ ...row, a: 0, b: 0, c: 0, d: 0, e: 0, f: 0 }));
    render(<LinesCard title="Zero lines" data={zeros} xKey="day" lines={SIX} />);
    expect(screen.queryByText("No data yet.")).toBeNull();
    expect(screen.getByRole("img", { name: "Zero lines — line chart" })).toBeTruthy();
  });
});
