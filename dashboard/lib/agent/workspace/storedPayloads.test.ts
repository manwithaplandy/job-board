// GOLDEN STORED PAYLOADS (final review I2a). Every file in __fixtures__/ is a WorkspacePayload of the
// shape that exists in the database: agent_surfaces rows (variant 1, payload version 3) written by
// accepted edit_workspace calls. The schema must keep accepting every one of them, unchanged.
//
// If this test fails after a schema change, the change has orphaned stored workspaces: the page
// would show them as failed to load and the agent could not edit them. Do NOT edit or delete a
// fixture to make it pass. Either loosen the schema so it still reads these rows, or write a
// migration of the stored rows first and then change the fixtures to the migrated shape.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { NATIVE_ELEMENT_TYPES, parseWorkspacePayload, WorkspacePayloadSchema } from "@/lib/agent/workspace/schema";

const DIR = join(__dirname, "__fixtures__");
const fixtures = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((name): { name: string; raw: unknown } => ({ name, raw: JSON.parse(readFileSync(join(DIR, name), "utf8")) }));

describe("stored workspace payloads", () => {
  test("cover every element type, a code view, a legacy view, tab state and a funnel with three metric definitions", () => {
    const parsed = fixtures.map((f) => parseWorkspacePayload(f.raw));
    const elements = parsed.flatMap((p) => p?.tabs.flatMap((t) => t.elements) ?? []);
    const types = new Set(elements.map((e) => e.type));
    for (const type of [...NATIVE_ELEMENT_TYPES, "CodeView", "LegacyView"]) expect(types, type).toContain(type);
    expect(parsed.some((p) => p?.tabs.some((t) => t.state !== undefined))).toBe(true);
    expect(elements.some((e) => e.type === "FunnelDiagnostic" && e.stageMetric && e.trendMetric && e.responseRateMetric)).toBe(true);
    // One fixture holds all of it at once.
    const every = parsed.find((p) => {
      const own = new Set(p?.tabs.flatMap((t) => t.elements.map((e) => e.type)));
      return own.size === NATIVE_ELEMENT_TYPES.length + 2;
    });
    expect(every).toBeDefined();
  });

  test.each(fixtures)("$name parses and round-trips unchanged", ({ raw }) => {
    const result = WorkspacePayloadSchema.safeParse(raw);
    expect(result.success ? [] : result.error.issues).toEqual([]);
    const parsed = parseWorkspacePayload(raw);
    // Nothing is dropped, added or rewritten: stored as read, read as stored.
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(raw);
    expect(parseWorkspacePayload(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });
});
