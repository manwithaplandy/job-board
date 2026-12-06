import { expect, test } from "vitest";
import { intentViewHref, writeViewHref } from "./UndoToast";

test("each write tool links the page that shows its change", () => {
  expect(writeViewHref("set_shortlist_state")).toBe("/shortlist");
  expect(writeViewHref("set_application_stage")).toBe("/applications");
  expect(writeViewHref("add_application_note")).toBe("/applications");
  expect(writeViewHref("update_document_draft")).toBe("/documents");
  expect(writeViewHref("set_resume")).toBe("/documents");
});

test("an unknown tool, an inherited property name, or a change no page shows links nothing", () => {
  // No page renders the pinned analytics tiles: /analytics is the operator pipeline dashboard.
  expect(writeViewHref("set_analytics_tiles")).toBeNull();
  expect(writeViewHref("some_new_tool")).toBeNull();
  expect(writeViewHref("toString")).toBeNull();
});

test("workspace write intents link their page; other intents link nothing", () => {
  const JOB = "00000000-0000-4000-8000-000000000001";
  expect(intentViewHref({ name: "shortlist.set", jobId: JOB, state: "shortlisted" } as never)).toBe("/shortlist");
  expect(intentViewHref({ name: "application.set_stage", jobId: JOB, stage: "applied" } as never)).toBe("/applications");
  expect(intentViewHref({ name: "analytics.pin" } as never)).toBeNull();
  expect(intentViewHref({ name: "compare", jobIds: [JOB, JOB] } as never)).toBeNull();
});
