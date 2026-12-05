// Find-and-replace edits on a code view's document (plan Task 4.1, spec S7.2), and the stored code
// view rows an `edit_code` op may start from. Pure: the reducer (ops.ts) applies the edits and the
// store (store.ts) and the eval re-run (evals/asserts.ts) build the rows from what they read.
//
// Matching is on the exact document text: no patterns, no case or whitespace folding. Each `find`
// must occur exactly once (overlapping occurrences count) in the document as the edits before it
// left it. Error lines carry fixed text, indexes and counts only: `find` and `replace` are model
// text and either can be a whole document.
import { z } from "zod";
import type { GatheredData } from "@/lib/agent/gathered";
import { parseStoredBindings } from "@/lib/agent/gatheredSchema";
import type { StoredSurface } from "@/lib/agent/surfaces/store";
import { SurfacePayloadV1Schema } from "@/lib/agent/surfaces/v1/blocks";
import { SurfacePayloadV3Schema, V3_LIMITS, type SurfacePayloadV3 } from "@/lib/agent/surfaces/v3/document";
import { canMountSandbox } from "@/lib/agent/surfaces/v3/mount";
import { parseOrNull } from "@/lib/zodParse";

export type CodeEdit = { find: string; replace: string };

/** One edit as the model writes it. Neither side can usefully be longer than a whole document. */
export const CodeEditSchema = z
  .object({
    find: z.string().min(1, "must not be empty").max(V3_LIMITS.maxBytes),
    replace: z.string().max(V3_LIMITS.maxBytes),
  })
  .strict() satisfies z.ZodType<CodeEdit>;

/** The line for an edit whose `find` did not occur exactly once. */
export const codeEditMatchLine = (index: number, matches: number) =>
  `edits.${index}.find: matched ${matches} times; it must match exactly once`;

/** Occurrences of `find` in `text`, overlapping ones included. `find` is not empty. */
function occurrences(text: string, find: string): { count: number; first: number } {
  let count = 0;
  let first = -1;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + 1)) {
    if (count === 0) first = at;
    count += 1;
  }
  return { count, first };
}

/**
 * Applies `edits` in order to `html`. Stops at the first edit that fails: the edits after it were
 * written against a document it would have changed.
 */
export function applyCodeEdits(html: string, edits: readonly CodeEdit[]): { ok: true; html: string } | { ok: false; errors: string[] } {
  let doc = html;
  for (const [i, edit] of edits.entries()) {
    if (edit.find.length === 0) return { ok: false, errors: [`edits.${i}.find: must not be empty`] };
    if (edit.find === edit.replace) return { ok: false, errors: [`edits.${i}.replace: is the same as find; the edit changes nothing`] };
    const { count, first } = occurrences(doc, edit.find);
    if (count !== 1) return { ok: false, errors: [codeEditMatchLine(i, count)] };
    // Sliced, not String.replace, so a "$&" in the replacement stays literal.
    doc = doc.slice(0, first) + edit.replace + doc.slice(first + edit.find.length);
  }
  return { ok: true, html: doc };
}

/** A stored code view row as an `edit_code` op sees it. */
export interface CodeRow {
  /** The row's document, title and host actions, which the edited row keeps. */
  payload: SurfacePayloadV3;
  /** The row's own gathered data: what its frame is handed, and what host actions are checked against. */
  gathered: GatheredData;
  /** False for a row the page would not mount (canMountSandbox, or no variant 1 fallback): it cannot be edited. */
  mountable: boolean;
}

/**
 * The code view rows an edit may start from, by row id. The caller passes only rows it read for the
 * conversation's own user and thread. A row whose document or gathered data does not parse is left
 * out, so an edit of it is refused like an edit of a missing row.
 */
export function editableCodeRows(rows: readonly StoredSurface[]): Record<string, CodeRow> {
  const out: Record<string, CodeRow> = {};
  for (const row of rows) {
    if (row.variant !== 3) continue;
    const payload = parseOrNull(SurfacePayloadV3Schema, row.payload);
    const bindings = parseStoredBindings(row.gathered);
    if (payload === null || bindings === null) continue;
    // The page mounts a frame only with a fallback that parses as variant 1 (surfaces/host.ts).
    const fallback = row.fallbackPayload === null ? null : parseOrNull(SurfacePayloadV1Schema, row.fallbackPayload);
    out[row.id] = { payload, gathered: bindings.gathered, mountable: fallback !== null && canMountSandbox(row) };
  }
  return out;
}
