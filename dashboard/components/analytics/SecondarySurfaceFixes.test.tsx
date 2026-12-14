// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import type { PipelineSnapshot, RunSeries } from "@/lib/metrics";
import { InfoTip } from "./InfoTip";
import { KpiStrip } from "./KpiStrip";

afterEach(cleanup);

describe("analytics compact surface fixes", () => {
  test("a term with a definition is a named, keyboard-reachable control", () => {
    render(<InfoTip term="Errors" gloss="Failed review attempts.">Errors</InfoTip>);
    const trigger = screen.getByRole("button", { name: "Errors. Failed review attempts." });
    expect(trigger.tabIndex).toBe(0);
  });
  test("the companies page keeps its link to the preferences", () => {
    const companies = readFileSync("components/companies/CompaniesView.tsx", "utf8");
    expect(companies).toContain('<Link href="/profile" isStandalone>Edit preferences</Link>');
  });
  test("a KPI tile's trend shows the direction with its words and the prior week's number", () => {
    const snapshot = {
      funnel: { jobs: { open: 10, unreviewed: 4, reviewed: 6, approved: 3, applied: 1 }, companies: { include: 2 } },
    } as unknown as PipelineSnapshot;
    const series = {
      jobDiscovery: [{ day: "2026-07-12", new_jobs: 30 }, { day: "2026-07-03", new_jobs: 10 }],
      review: [],
    } as unknown as RunSeries;
    render(<KpiStrip snapshot={snapshot} series={series} nowIso="2026-07-13T12:00:00.000Z" />);
    expect(screen.getByText("30 found this week")).toBeTruthy();
    expect(screen.getByText("prior 7d 10")).toBeTruthy();
  });
  test("renders every KPI as its own named group", () => {
    const snapshot = {
      funnel: {
        jobs: { open: 10, unreviewed: 4, reviewed: 6, approved: 3, applied: 1 },
        companies: { include: 2 },
      },
    } as unknown as PipelineSnapshot;
    const series = { jobDiscovery: [], review: [] } as unknown as RunSeries;
    render(<KpiStrip snapshot={snapshot} series={series} nowIso="2026-07-13T12:00:00.000Z" />);

    const groups = screen.getAllByRole("group");
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual([
      "Discovery jobs: 10", "Awaiting review: 4", "Approved matches: 3", "Applied: 1", "Companies tracked: 2",
    ]);
  });

  test("is one named button that shows its definition on focus and toggles on a press", () => {
    render(<InfoTip term="Open jobs" gloss="Jobs currently open.">Open jobs</InfoTip>);
    const trigger = screen.getByRole("button", { name: "Open jobs. Jobs currently open." });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("tooltip")).toBeNull();

    act(() => trigger.focus());
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("tooltip").textContent).toContain("Jobs currently open.");

    // (Escape and the keyboard activation are Astryx's, and are driven in a real browser by tests/theme/secondary.spec.ts.)
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });
});

test('discovery totals do not claim employer openness and distinguish retained applied history', async () => {
  const {FunnelSection}=await import('./FunnelSection');
  const funnel={companies:{tracked:1,active:1,discovery_sourced:1,reviewed:1,include:1,exclude:0,unknown:0,backlog:0},jobs:{ever_seen:4,open:2,closed:1,reviewed:2,gate_rejected:0,approved:1,applied:3,denied:0,manual_rejected:0,unreviewed:0,errors:0}};
  render(<FunnelSection funnel={funnel}/>);
  expect(screen.getByText('In discovery')).toBeTruthy();
  expect(screen.getAllByText('100% of discovery')).toHaveLength(1);
  expect(screen.getAllByText('0.0% of discovery')).toHaveLength(1);
  expect(screen.queryByText(/of open/)).toBeNull();
  expect(screen.queryByText(/of approved/)).toBeNull();
  expect(screen.getByText(/Applied totals include retained history/)).toBeTruthy();
});
