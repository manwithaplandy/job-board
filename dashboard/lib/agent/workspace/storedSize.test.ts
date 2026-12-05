// Stage 3 review F4: the byte caps agent_save_surface enforces, mirrored in code, and the measure
// that applies them. The database test (workspace/store.db.test.ts) checks the measure against
// Postgres itself and the refusal end to end.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  STORED_GATHERED_MAX_BYTES,
  STORED_PAYLOAD_MAX_BYTES,
  storedJsonBytes,
  workspaceTooLargeLine,
} from "@/lib/agent/workspace/storedSize";

describe("stored row caps", () => {
  test("equal the numbers in agent_save_surface (schema.sql)", () => {
    const schema = readFileSync(path.resolve(__dirname, "..", "..", "..", "..", "schema.sql"), "utf8");
    const fn = schema.match(/CREATE OR REPLACE FUNCTION public\.agent_save_surface\([\s\S]*?\n\$\$;/)?.[0] ?? "";
    expect(fn).toContain("'surface too large'");
    expect(fn).toMatch(new RegExp(`octet_length\\(p_payload::text\\), 0\\) > ${STORED_PAYLOAD_MAX_BYTES}\\b`));
    expect(fn).toMatch(new RegExp(`octet_length\\(p_fallback::text\\), 0\\) > ${STORED_PAYLOAD_MAX_BYTES}\\b`));
    expect(fn).toMatch(new RegExp(`octet_length\\(p_gathered::text\\), 0\\) > ${STORED_GATHERED_MAX_BYTES}\\b`));
  });

  test("the refusal line interpolates numbers only", () => {
    expect(workspaceTooLargeLine(341_000)).toBe("The workspace would be 334 kB; the limit is 256 kB. Remove a tab or shorten notes.");
  });
});

describe("storedJsonBytes", () => {
  test("counts jsonb's printed form: a space after each colon and each comma, multibyte text in UTF-8", () => {
    expect(storedJsonBytes({ a: 1, b: [1, 2] })).toBe('{"a": 1, "b": [1, 2]}'.length);
    expect(storedJsonBytes({ t: "é\n\"" })).toBe(Buffer.byteLength('{"t": "é\\n\\""}', "utf8"));
    expect(storedJsonBytes({ gone: undefined, kept: null })).toBe('{"kept": null}'.length);
    expect(storedJsonBytes([])).toBe(2);
  });

  test("is larger than JSON.stringify's length for a workspace-shaped value, by its separators", () => {
    const v = { tabs: [{ id: "a", elements: [{ id: "x", text: "y" }] }] };
    expect(storedJsonBytes(v)).toBeGreaterThan(JSON.stringify(v).length);
  });
});
