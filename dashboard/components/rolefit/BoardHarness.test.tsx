// @vitest-environment jsdom
// Task M fix round 2, A1: the gallery board asks production for nothing. The board reads the visitor's saved filters
// (GET /api/board-filters, with their credentials) and a posting's detail (GET /api/jobs/<id>) with its own fetch
// calls; in the gallery both are answered by the harness, in the browser, from the fixture.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import { GallerySeal } from "@/app/ui-gallery/GallerySeal";
import { DEFAULT_FILTERS } from "@/lib/rolefit/filter";
import { parseBoardFilters } from "@/lib/rolefit/boardFilters";
import { parseJobDetailResponse } from "@/lib/jobPayloadNotice";
import { BOARD_HARNESS_RELEASE, BoardHarness, HARNESS_JOBS } from "./BoardHarness";

const network = vi.fn(async () => new Response("from the network"));
let warn: MockInstance<typeof console.warn>;
let error: MockInstance<typeof console.error>;
const originalFetch = window.fetch;

beforeEach(() => {
  network.mockClear();
  window.fetch = network as unknown as typeof fetch;
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, writable: true, value: vi.fn(() => true) });
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  window.fetch = originalFetch;
  delete (navigator as { sendBeacon?: unknown }).sendBeacon;
  warn.mockRestore();
  error.mockRestore();
});

type Read = { name: string; args: unknown[] };
const reads = () => JSON.parse(screen.getByTestId("read").textContent ?? "[]") as Read[];
const blocked = () => JSON.parse(screen.getByTestId("gallery-blocked").textContent ?? "[]") as unknown[];
const refusals = () => warn.mock.calls.map((call) => String(call[0])).filter((text) => text.startsWith("The gallery refused"));
const mount = async (props: Parameters<typeof BoardHarness>[0] = {}) => {
  render(<GallerySeal><BoardHarness {...props} /></GallerySeal>);
  // The board's own read of the saved filters, made as it mounts, has been answered.
  await vi.waitFor(() => expect(reads().map((r) => r.name)).toContain("readFilters"));
};
const detailPath = (id: string) => `/api/jobs/${encodeURIComponent(id)}`;

describe("the gallery board's reads are answered by the harness", () => {
  test("opening the board: its read of the saved filters is answered with the fixture's, and nothing reaches the seal or the network", async () => {
    await mount();
    expect(reads()).toEqual([{ name: "readFilters", args: [] }]);
    const res = await fetch("/api/board-filters", { credentials: "same-origin" });
    expect(res.status).toBe(200);
    expect(parseBoardFilters(await res.json())).toEqual(DEFAULT_FILTERS);
    expect(network).not.toHaveBeenCalled();
    expect(blocked()).toEqual([]);
    expect(refusals()).toEqual([]);
  });

  test("saved filters given to the harness are what the read answers with; `error` answers as a route that failed", async () => {
    const saved = { remote: "remote", sort: "newest" };
    await mount({ saved: JSON.stringify(saved) });
    expect(await (await fetch("/api/board-filters")).json()).toEqual(saved);
    cleanup();
    await mount({ saved: "error" });
    const res = await fetch("/api/board-filters");
    expect(res.status).toBe(500);
    cleanup();
    // Text that is not JSON is not passed on as an answer: the fixture's filters are.
    await mount({ saved: "{not json" });
    expect(parseBoardFilters(await (await fetch("/api/board-filters")).json())).toEqual(DEFAULT_FILTERS);
    expect(network).not.toHaveBeenCalled();
  });

  test("a posting's detail is answered with the fixture's posting for that row, by the id the path carries", async () => {
    await mount();
    const row = HARNESS_JOBS[1];
    const res = await fetch(detailPath(row.id));
    expect(res.status).toBe(200);
    const detail = parseJobDetailResponse(await res.json());
    expect(detail.url).toBe(row.url);
    expect(detail.description).toContain("About the role");
    expect(detail.description).toContain(row.title);
    await vi.waitFor(() => expect(reads().at(-1)).toEqual({ name: "readDetail", args: [row.id] }));
    // An id the fixture does not hold is answered as the route answers one it does not know.
    const unknown = await fetch(detailPath("workday:acme:wd5:careers:/job/Austin/Engineer_R-1"));
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not found" });
    expect(network).not.toHaveBeenCalled();
    expect(blocked()).toEqual([]);
  });

  test("detail=missing: every posting's detail is a 404, the state the detail pane's Retry is drawn for", async () => {
    await mount({ detail: "missing" });
    expect((await fetch(detailPath("harness-1"))).status).toBe(404);
    expect((await fetch(detailPath("harness-1"))).status).toBe(404);
    expect(network).not.toHaveBeenCalled();
  });

  test("detail=fail-once: the first read fails and the next is answered", async () => {
    await mount({ detail: "fail-once" });
    expect((await fetch(detailPath("harness-2"))).status).toBe(500);
    expect((await fetch(detailPath("harness-2"))).status).toBe(200);
    expect((await fetch(detailPath("harness-3"))).status).toBe(200);
  });

  test("hold: the first detail read waits for the page's release event, so a spec can see the loading state", async () => {
    await mount({ hold: true });
    let answered = false;
    const first = fetch(detailPath("harness-2")).then((res) => { answered = true; return res; });
    await act(async () => { await new Promise((turn) => setTimeout(turn, 20)); });
    expect(answered).toBe(false);
    window.dispatchEvent(new Event(BOARD_HARNESS_RELEASE));
    expect((await first).status).toBe(200);
    // Only the first is held.
    expect((await fetch(detailPath("harness-3"))).status).toBe(200);
  });

  test("the harness answers those two reads and the filter save only: any other route handler still meets the seal", async () => {
    await mount();
    await expect(fetch("/api/generations")).rejects.toThrow("The gallery refused GET /api/generations");
    await expect(fetch("/api/jobs")).rejects.toThrow("The gallery refused GET /api/jobs");
    await expect(fetch("/api/jobs/harness-1", { method: "DELETE" })).rejects.toThrow("The gallery refused DELETE /api/jobs/harness-1");
    expect(network).not.toHaveBeenCalled();
  });
});
