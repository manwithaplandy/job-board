// @vitest-environment jsdom
// The review-progress indicator (plan Task 1.20). Final review I1: when a review it watched settles,
// it tells the page (onSettled), so the workspace reloads and its scores are not left stale.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const shortlist = vi.hoisted(() => ({ refreshSuggestedAction: vi.fn() }));
vi.mock("@/app/actions/shortlist", () => shortlist);
// The agent host (refreshSuggested comes through it) reads the router for its navigations.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { REVIEW_POLL_MS, ReviewProgress } from "./ReviewProgress";

const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>();
const answers = (...statuses: Array<string | null>) => {
  for (const status of statuses) fetchMock.mockImplementationOnce(async () => Response.json({ status, reviewedToday: 3 }));
};
/** Lets the fetch answer and its state land, moving fake time on by `ms`. */
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  shortlist.refreshSuggestedAction.mockReset().mockResolvedValue(0);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a watched review that finishes calls onSettled once, beside filling the suggestions", async () => {
  answers("running", "done");
  const onSettled = vi.fn();
  render(<ReviewProgress watch={1} onSettled={onSettled} />);
  await settle();
  expect(screen.getByText(/Reviewing jobs/)).toBeTruthy();
  expect(onSettled).not.toHaveBeenCalled();
  await settle(REVIEW_POLL_MS);
  expect(screen.getByText(/Review finished/)).toBeTruthy();
  expect(onSettled).toHaveBeenCalledTimes(1);
  expect(shortlist.refreshSuggestedAction).toHaveBeenCalledTimes(1);
});

test("a watched review that fails also calls onSettled; one never seen running does not", async () => {
  answers("running", "failed");
  const onSettled = vi.fn();
  const { unmount } = render(<ReviewProgress watch={1} onSettled={onSettled} />);
  await settle();
  await settle(REVIEW_POLL_MS);
  expect(screen.getByText(/could not finish/)).toBeTruthy();
  expect(onSettled).toHaveBeenCalledTimes(1);
  unmount();

  answers("done");
  const quiet = vi.fn();
  render(<ReviewProgress watch={1} onSettled={quiet} />);
  await settle(REVIEW_POLL_MS);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(quiet).not.toHaveBeenCalled();
});
