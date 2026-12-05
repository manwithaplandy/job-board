// The edit_workspace tool's output (plan Tasks 3.5 and 3.6): one schema, read by the tool and by
// the page, which treats a stored part's output as untrusted data.
import { expect, test } from "vitest";
import { acceptedEditReceipt, EditWorkspaceOutputSchema } from "./editOutput";

const SURFACE = "aaaaaaaa-0000-4000-8000-0000000000a1";
const receipt = { text: "Added tab Compare", tabId: "compare", elementIds: ["matrix"] };

test("each of the three outcomes parses", () => {
  expect(EditWorkspaceOutputSchema.safeParse({ outcome: "valid", surfaceId: SURFACE, rev: 2, receipt, index: "<workspace_index>" }).success).toBe(true);
  expect(EditWorkspaceOutputSchema.safeParse({ outcome: "repaired", surfaceId: SURFACE, rev: 2, receipt: { ...receipt, tabId: null }, index: "" }).success).toBe(true);
  expect(EditWorkspaceOutputSchema.safeParse({ outcome: "invalid", errors: ["op 0: tabId: required"], index: "" }).success).toBe(true);
  expect(EditWorkspaceOutputSchema.safeParse({ outcome: "limit", errors: ["This turn already has 3 workspace edits."] }).success).toBe(true);
});

test("an accepted output gives its receipt; invalid, limit and junk give none", () => {
  expect(acceptedEditReceipt({ outcome: "valid", surfaceId: SURFACE, rev: 2, receipt, index: "" })).toEqual(receipt);
  expect(acceptedEditReceipt({ outcome: "invalid", errors: ["x"], index: "" })).toBeNull();
  expect(acceptedEditReceipt({ outcome: "limit", errors: ["x"] })).toBeNull();
  expect(acceptedEditReceipt("valid")).toBeNull();
  expect(acceptedEditReceipt({ outcome: "valid", surfaceId: "nope", rev: 2, receipt, index: "" })).toBeNull();
  expect(acceptedEditReceipt({ outcome: "valid", surfaceId: SURFACE, rev: 2, receipt: { ...receipt, tabId: "Not A Slug" }, index: "" })).toBeNull();
  expect(acceptedEditReceipt(undefined)).toBeNull();
});
