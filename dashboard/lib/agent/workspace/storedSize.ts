// The byte caps `agent_save_surface` enforces on a stored row (schema.sql: 'surface too large' over
// 262,144 bytes of payload or fallback, or 1,048,576 of gathered), mirrored here so an edit over
// them is refused in code with a line the model can act on (spec S6.4, S7.4) instead of failing
// the write. A test reads schema.sql and keeps these numbers equal to the function's. Pure.

/** agent_save_surface's cap on `octet_length(p_payload::text)` and `octet_length(p_fallback::text)`. */
export const STORED_PAYLOAD_MAX_BYTES = 262_144;
/** agent_save_surface's cap on `octet_length(p_gathered::text)`. */
export const STORED_GATHERED_MAX_BYTES = 1_048_576;

const kB = (bytes: number) => Math.ceil(bytes / 1024);

/** The refusal lines. Only numbers are interpolated: no model text reaches them. */
export const workspaceTooLargeLine = (bytes: number) =>
  `The workspace would be ${kB(bytes)} kB; the limit is ${kB(STORED_PAYLOAD_MAX_BYTES)} kB. Remove a tab or shorten notes.`;
export const codeViewTooLargeLine = (bytes: number) =>
  `A code view in this edit would be ${kB(bytes)} kB stored; the limit is ${kB(STORED_PAYLOAD_MAX_BYTES)} kB. Shorten its document.`;
export const fallbackTooLargeLine = (bytes: number) =>
  `The workspace's fallback would be ${kB(bytes)} kB; the limit is ${kB(STORED_PAYLOAD_MAX_BYTES)} kB. Finish in text and edit the workspace in a new turn.`;
export const gatheredTooLargeLine = (bytes: number) =>
  `This turn has read ${kB(bytes)} kB of data; an edit can store at most ${kB(STORED_GATHERED_MAX_BYTES)} kB. Finish in text and edit the workspace in a new turn.`;

/**
 * The bytes of `value` as Postgres measures a jsonb value's text (`octet_length(x::jsonb::text)`):
 * the value JSON.stringify sends, printed the way jsonb prints it, with ", " between items and ": "
 * after each key. Strings are escaped alike by both. A number jsonb prints in another form (an
 * exponent such as 1e21) can differ by a few bytes; stored workspace numbers are small.
 */
export function storedJsonBytes(value: unknown): number {
  const sent = JSON.stringify(value);
  if (sent === undefined) return 0;
  return new TextEncoder().encode(jsonbText(JSON.parse(sent))).length;
}

function jsonbText(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonbText).join(", ")}]`;
  if (v !== null && typeof v === "object") {
    return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${jsonbText(x)}`).join(", ")}}`;
  }
  return JSON.stringify(v);
}
