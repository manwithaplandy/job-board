// A tab's reactive state (spec S11 "User state wins", plan Task 3.5): the stored tab.state with the
// user's own changes on top, until an accepted edit sets the same key.
import { describe, expect, test } from "vitest";
import { dropAgentSetKeys, effectiveTabState, recordUserChange } from "./tabState";

describe("effectiveTabState", () => {
  test("the user's keys win, weights merged per weight", () => {
    expect(effectiveTabState({ weights: { pay: 30, fit: 40 }, remoteOnly: false }, { weights: { pay: 70 }, remoteOnly: true })).toEqual({
      weights: { pay: 70, fit: 40 },
      remoteOnly: true,
    });
    expect(effectiveTabState(undefined, undefined)).toEqual({});
    expect(effectiveTabState({ hideFlagged: true }, undefined)).toEqual({ hideFlagged: true });
  });
});

describe("recordUserChange", () => {
  test("only keys whose value differs from what shows are the user's", () => {
    const shown = { weights: { pay: 30, fit: 40, remote: 10, requirements: 20 }, remoteOnly: false };
    const user = recordUserChange(shown, undefined, { weights: { pay: 70, fit: 40, remote: 10, requirements: 20 }, remoteOnly: false });
    expect(user).toEqual({ weights: { pay: 70 } });
  });

  test("earlier user keys stay", () => {
    expect(recordUserChange({ remoteOnly: true }, { remoteOnly: true }, { activePrepTab: "cover" })).toEqual({ remoteOnly: true, activePrepTab: "cover" });
  });
});

describe("dropAgentSetKeys", () => {
  test("a key the stored state changed is dropped from the user's; the rest stay", () => {
    const user = { weights: { pay: 70, fit: 60 }, remoteOnly: true };
    expect(dropAgentSetKeys(user, { weights: { pay: 30 } }, { weights: { pay: 55 } })).toEqual({ weights: { fit: 60 }, remoteOnly: true });
  });

  test("an unchanged stored state drops nothing", () => {
    const user = { weights: { pay: 70 }, remoteOnly: true };
    expect(dropAgentSetKeys(user, { weights: { pay: 30 } }, { weights: { pay: 30 } })).toBe(user);
  });

  test("a top-level key the agent set or cleared is dropped; an emptied weights goes", () => {
    expect(dropAgentSetKeys({ remoteOnly: true, weights: { pay: 70 } }, { remoteOnly: false, weights: { pay: 1 } }, { weights: { pay: 2 } })).toEqual({});
  });
});
