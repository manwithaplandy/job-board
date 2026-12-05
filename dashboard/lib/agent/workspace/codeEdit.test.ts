// Find-and-replace edits on a code view's document (plan Task 4.1, spec S7.2).
import { describe, expect, it } from "vitest";
import { applyCodeEdits, CodeEditSchema, codeEditMatchLine, editableCodeRows } from "@/lib/agent/workspace/codeEdit";
import { emptyGathered } from "@/lib/agent/gathered";
import type { StoredSurface } from "@/lib/agent/surfaces/store";

const DOC = '<div id="total">Total</div><script>host.onInit(function (data) { void data; });</script>';

describe("applyCodeEdits", () => {
  it("replaces the one match", () => {
    expect(applyCodeEdits(DOC, [{ find: "Total</div>", replace: "Sum</div>" }])).toEqual({
      ok: true,
      html: '<div id="total">Sum</div><script>host.onInit(function (data) { void data; });</script>',
    });
  });

  it("fails on zero or several matches, naming the edit and the count, never the text", () => {
    expect(applyCodeEdits(DOC, [{ find: "Nowhere", replace: "x" }])).toEqual({ ok: false, errors: [codeEditMatchLine(0, 0)] });
    expect(codeEditMatchLine(0, 0)).toBe("edits.0.find: matched 0 times; it must match exactly once");
    const twice = applyCodeEdits(DOC, [{ find: "Total</div>", replace: "Sum</div>" }, { find: "data", replace: "rows" }]);
    expect(twice).toEqual({ ok: false, errors: ["edits.1.find: matched 2 times; it must match exactly once"] });
    expect(JSON.stringify(twice)).not.toContain("rows");
  });

  it("counts overlapping matches, so an ambiguous find is refused", () => {
    expect(applyCodeEdits("<p>aaa</p>", [{ find: "aa", replace: "b" }])).toEqual({ ok: false, errors: [codeEditMatchLine(0, 2)] });
  });

  it("each edit sees the document as the edits before it left it", () => {
    const r = applyCodeEdits(DOC, [
      { find: "Total</div>", replace: "Sum</div><p>Note</p>" },
      { find: "<p>Note</p>", replace: "<p>Updated</p>" },
    ]);
    expect(r).toEqual({ ok: true, html: '<div id="total">Sum</div><p>Updated</p><script>host.onInit(function (data) { void data; });</script>' });
    // The first edit's text is gone, so a second edit naming it no longer matches.
    expect(applyCodeEdits(DOC, [{ find: "Total</div>", replace: "Sum</div>" }, { find: "Total</div>", replace: "x" }])).toEqual({
      ok: false,
      errors: [codeEditMatchLine(1, 0)],
    });
  });

  it("matches the exact text: no case or whitespace folding, no patterns", () => {
    expect(applyCodeEdits(DOC, [{ find: "total</DIV>", replace: "x" }])).toEqual({ ok: false, errors: [codeEditMatchLine(0, 0)] });
    expect(applyCodeEdits(DOC, [{ find: "Total </div>", replace: "x" }])).toEqual({ ok: false, errors: [codeEditMatchLine(0, 0)] });
    expect(applyCodeEdits("<p>a.c</p><p>abc</p>", [{ find: "a.c", replace: "x" }])).toEqual({ ok: true, html: "<p>x</p><p>abc</p>" });
  });

  it("inserts the replacement literally, with no $ patterns", () => {
    expect(applyCodeEdits("<p>A</p>", [{ find: "A", replace: "$&$1$$" }])).toEqual({ ok: true, html: "<p>$&$1$$</p>" });
  });

  it("refuses an empty find and an edit that changes nothing", () => {
    expect(applyCodeEdits(DOC, [{ find: "", replace: "x" }])).toEqual({ ok: false, errors: ["edits.0.find: must not be empty"] });
    expect(applyCodeEdits(DOC, [{ find: "Total", replace: "Total" }])).toEqual({
      ok: false,
      errors: ["edits.0.replace: is the same as find; the edit changes nothing"],
    });
  });

  it("the schema takes find and replace only, and refuses an empty find", () => {
    expect(CodeEditSchema.safeParse({ find: "a", replace: "" }).success).toBe(true);
    expect(CodeEditSchema.safeParse({ find: "", replace: "b" }).success).toBe(false);
    expect(CodeEditSchema.safeParse({ find: "a", replace: "b", regex: true }).success).toBe(false);
  });
});

describe("editableCodeRows", () => {
  const FALLBACK = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "Pay" }] };
  const row = (id: string, over: Partial<StoredSurface> = {}): StoredSurface => ({
    id,
    threadId: "11111111-1111-4111-8111-111111111111",
    runId: null,
    variant: 3,
    payload: { variant: 3, title: "Pay", html: DOC },
    fallbackPayload: FALLBACK,
    gathered: { ...emptyGathered() },
    outcome: "valid",
    failure: null,
    supersedes: null,
    rerenderOf: null,
    model: null,
    latencyMs: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  });

  it("keeps a mountable row, marks a failed or unfallbacked one not mountable, and drops rows that do not parse", () => {
    const rows = editableCodeRows([
      row("good"),
      row("failed", { failure: "frame_error" }),
      row("bad-fallback", { fallbackPayload: { variant: 1, blocks: "nope" } }),
      row("no-fallback", { fallbackPayload: null }),
      row("bad-gathered", { gathered: { jobs: "nope" } }),
      row("bad-payload", { payload: { variant: 3, title: "Pay" } }),
      row("native", { variant: 1, payload: { variant: 1, blocks: [] } }),
    ]);
    expect(Object.keys(rows).sort()).toEqual(["bad-fallback", "failed", "good", "no-fallback"]);
    expect(rows.good).toMatchObject({ mountable: true, payload: { variant: 3, title: "Pay", html: DOC } });
    expect(rows.failed?.mountable).toBe(false);
    // The page mounts a frame only with a fallback that parses as variant 1.
    expect(rows["bad-fallback"]?.mountable).toBe(false);
    expect(rows["no-fallback"]?.mountable).toBe(false);
  });
});
