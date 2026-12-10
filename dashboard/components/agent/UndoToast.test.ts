import { expect, test } from "vitest";
import { intentToastKey, intentViewHref, showUndoToast, showViewToast, writeViewHref } from "./UndoToast";
import type { AppToast, AppToastOptions } from "@/components/ui/useAppToast";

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

// Fix round 4 (B2): the workspace intent's toast is keyed by its job and action, so a repeated press replaces it.
test("a workspace intent's toast key is its action and job; an intent with no job has none", () => {
  const JOB = "00000000-0000-4000-8000-000000000001";
  const OTHER = "00000000-0000-4000-8000-000000000002";
  const on = intentToastKey({ name: "shortlist.set", jobId: JOB, state: "shortlisted" });
  expect(on).toBe(`shortlist.set:${JOB}`);
  expect(intentToastKey({ name: "shortlist.set", jobId: JOB, state: "skipped" }), "the same control's other state").toBe(on);
  expect(intentToastKey({ name: "shortlist.set", jobId: OTHER, state: "shortlisted" })).not.toBe(on);
  expect(intentToastKey({ name: "application.set_stage", jobId: JOB, stage: "applied" })).toBe(`application.set_stage:${JOB}`);
  expect(intentToastKey({ name: "compare", jobIds: [JOB, OTHER] })).toBeNull();
});

test("the toast helpers pass the key on", () => {
  const calls: Array<AppToastOptions | undefined> = [];
  const toast: AppToast = {
    info: (_b, _a, o) => (calls.push(o), () => {}),
    error: (_b, _a, o) => (calls.push(o), () => {}),
  };
  const view = { href: "/shortlist", go() {} };
  showUndoToast(toast, { text: "Shortlisted", actionId: 1, undo: async () => ({ ok: true }) as never, view, key: "k" });
  showViewToast(toast, { text: "Shortlisted", view, key: "k" });
  showViewToast(toast, { text: "Shortlisted", key: "k" });
  expect(calls.map((o) => o?.key)).toEqual(["k", "k", "k"]);
});
