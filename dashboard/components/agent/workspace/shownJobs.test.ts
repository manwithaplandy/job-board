import { describe, expect, test } from "vitest";
import type { HostSurface } from "@/lib/agent/surfaces/host";
import type { HostWorkspace } from "@/lib/agent/workspace/host";
import { emptyGathered } from "@/lib/agent/gathered";
import { jobFacts, JOB_A, JOB_B } from "@/lib/agent/surfaces/v1/testFixtures";
import { shownJobIds } from "./shownJobs";

const workspaceOf = (surfaces: Partial<HostSurface>[]): HostWorkspace =>
  ({
    surfaceId: null,
    rev: 0,
    focusTabId: null,
    gathered: emptyGathered(),
    rows: {},
    codeViewsEnabled: false,
    tabOfSurface: {},
    tabs: [
      {
        id: "t",
        label: "t",
        elements: surfaces.map((s, i) => ({ id: `e${i}`, kind: "stored", type: "LegacyView", title: "x", surface: s as HostSurface })),
      },
    ],
  }) as HostWorkspace;

describe("shownJobIds", () => {
  test("no workspace shows no job", () => {
    expect(shownJobIds(null).size).toBe(0);
  });

  test("a stored view shows its gathered jobs and its package rows", () => {
    const ids = shownJobIds(
      workspaceOf([
        { gathered: { ...emptyGathered(), jobs: { [JOB_A]: jobFacts(JOB_A) } }, rows: {} },
        { gathered: emptyGathered(), rows: { packages: { [JOB_B]: {} as never } } },
      ]),
    );
    expect([...ids].sort()).toEqual([JOB_A, JOB_B].sort());
  });

  test("application rows name the jobs they show", () => {
    const ids = shownJobIds(workspaceOf([{ gathered: { ...emptyGathered(), applications: [{ jobId: JOB_B } as never] }, rows: {} }]));
    expect([...ids]).toEqual([JOB_B]);
  });

  test("the workspace's own gathered data and rows count too", () => {
    const w = workspaceOf([]);
    w.gathered = { ...emptyGathered(), jobs: { [JOB_A]: jobFacts(JOB_A) } };
    expect([...shownJobIds(w)]).toEqual([JOB_A]);
  });
});
