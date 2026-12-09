// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { JOB_A, gatheredFixture, jobFacts, reviewFacts } from "@/lib/agent/surfaces/v1/testFixtures";
import { TONES, type V2Node } from "@/lib/agent/surfaces/v2/tree";
import { JobHeadline } from "./blocks/shared";
import { TreeRenderer } from "./tree/TreeRenderer";

// Task 10 fix round 1 (A9): what a chip RENDERS, not what a file imports. Each tone the model can name draws an
// Astryx Badge (the theme's `astryx-badge` with its variant), with the variant the TONES mapping gives.

afterEach(cleanup);

const MAPPED = { neutral: "neutral", accent: "highlight", success: "success", warning: "warning", danger: "error" } as const;

/** A rendered Astryx Badge's variant, read from the markup Astryx gives it. */
function badges(container: HTMLElement): { text: string; variant: string | null }[] {
  return [...container.querySelectorAll<HTMLElement>(".astryx-badge")].map((el) => ({ text: el.textContent ?? "", variant: el.getAttribute("data-variant") }));
}

describe("a chip of each tone is an Astryx Badge with the mapped variant", () => {
  test("the tree's Badge node, every tone", () => {
    const root: V2Node = { type: "Stack", gap: "1", children: TONES.map((tone) => ({ type: "Badge", text: `chip ${tone}`, tone })) };
    const { container } = render(<TreeRenderer payload={{ variant: 2, root }} gathered={gatheredFixture()} onIntent={vi.fn()} />);
    expect(badges(container)).toEqual(TONES.map((tone) => ({ text: `chip ${tone}`, variant: MAPPED[tone] })));
  });

  test("a block's chips: the fit (accent) and Closed (warning) on a job headline", () => {
    const job = { ...jobFacts(JOB_A), closed: true };
    const review = { ...reviewFacts(JOB_A, 3), fitScore: 87 };
    const { container } = render(<JobHeadline job={job} review={review} />);
    const found = badges(container);
    expect(found.find((b) => b.text === "Closed")?.variant).toBe(MAPPED.warning);
    expect(found.find((b) => /87/.test(b.text))?.variant).toBe(MAPPED.accent);
    expect(found).toHaveLength(2);
  });
});
