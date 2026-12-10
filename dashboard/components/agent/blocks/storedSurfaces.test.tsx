// @vitest-environment jsdom
// Review Focus 2 (plan Task 10, S1): variant 1 surfaces stored before the Astryx change must still render. Every variant 1
// surface stored on disk (every recording under lib/agent/evals/recordings/v1: the stored rows the eval harness replays;
// and any fixtures/surfaces/v1-*.json, of which there are none today) is drawn through BlockList as the host draws it:
// its payload and gathered data total-parsed from the row. Each must parse (a payload that does not is replaced by the
// generic fallback surface, which is the renderer's "can't show this" path), render without throwing, and show its
// title as the list's heading. The recordings are frozen fixtures: this test only reads them.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildReplayList } from "@/lib/agent/evals/replay";
import { parseGathered } from "@/lib/agent/gatheredSchema";
import { SurfacePayloadV1Schema, V1_BLOCK_TYPES } from "@/lib/agent/surfaces/v1/blocks";
import { fallbackSurface } from "@/lib/agent/surfaces/v1/fallback";
import { parseOrNull } from "@/lib/zodParse";

vi.mock("@/components/generation/GenerationToastProvider", () => ({ useGenerationTracker: () => null }));

import { BlockList } from "./BlockList";
import { UNAVAILABLE_TEXT } from "./types";

afterEach(cleanup);

type Listed = ReturnType<typeof buildReplayList>[number];
/**
 * A stored variant 1 surface, chosen from the files on disk as the variant 2 test chooses its own (fix round 2, A6):
 * every variant 1 surface of a recording under recordings/v1, and any fixtures/surfaces/v1-*.json. A new stored
 * file is rendered here without editing this test.
 */
const isStoredV1 = (e: Pick<Listed, "name" | "source" | "variant">) => e.variant === 1 && (e.source === "v1" || /^fixture\/v1-[^/]+\.json$/.test(e.name));
const STORED = buildReplayList({ matrix: null, matrixSource: null, injection: null }).filter(isStoredV1);

describe("stored variant 1 surfaces render through the migrated blocks", () => {
  test("the files on disk hold variant 1 surfaces to render (so this cannot pass by rendering nothing)", () => {
    expect(STORED.length).toBeGreaterThan(0);
  });

  test("a variant 1 fixture added under fixtures/surfaces, or a recording that is not hand-written, is picked up", () => {
    expect(isStoredV1({ name: "fixture/v1-new.json", source: "fixture", variant: 1 })).toBe(true);
    expect(isStoredV1({ name: "v1/f_new.recorded.json#0", source: "v1", variant: 1 })).toBe(true);
    // Not variant 1, or not a stored file of this kind.
    expect(isStoredV1({ name: "fixture/v2-compare.json", source: "fixture", variant: 2 })).toBe(false);
    expect(isStoredV1({ name: "matrix/run/x.json#0", source: "matrix", variant: 1 })).toBe(false);
  });

  test.each(STORED.map((e) => [e.name, e] as const))("%s", (_name, entry) => {
    const gathered = parseGathered(entry.surface.gathered);
    expect(gathered, "gathered data parses").not.toBeNull();
    const payload = parseOrNull(SurfacePayloadV1Schema, entry.surface.payload);
    expect(payload, "the payload parses, so the host never swaps in the fallback surface").not.toBeNull();
    // The fallback surface has no title and only job cards, stats or a callout: a stored surface is not it.
    expect(payload!.title).toMatch(/\S/);
    expect(payload!.blocks).not.toEqual(fallbackSurface(gathered!).blocks);
    // Every block is a type BlockList draws (its switch has no default: an unknown type would draw nothing).
    for (const block of payload!.blocks) expect(V1_BLOCK_TYPES).toContain(block.type);

    expect(() => render(<BlockList payload={payload!} gathered={gathered!} surfaceKey={entry.surface.id} onIntent={() => {}} />)).not.toThrow();
    // The first heading of the surface is its title (BlockList's own h2 outside a view frame).
    const headings = screen.getAllByRole("heading");
    expect(headings[0].textContent).toBe(payload!.title);
    expect(headings[0].tagName).toBe("H2");
    // One drawn result per stored block, in order: the list's children after its title, each with content of its own.
    // (A block type whose switch arm draws nothing leaves a gap here, whatever the parse said.)
    const drawn = [...headings[0].parentElement!.children].filter((el) => el !== headings[0]);
    expect(drawn.length, "one drawn block per stored block").toBe(payload!.blocks.length);
    drawn.forEach((el, i) => expect((el.textContent ?? "").trim(), `block ${i} (${payload!.blocks[i].type}) drew content`).not.toBe(""));
    // Nothing fell back to the "not available" line for a job the recording did not read.
    expect(screen.queryByText(UNAVAILABLE_TEXT)).toBeNull();
  });
});
