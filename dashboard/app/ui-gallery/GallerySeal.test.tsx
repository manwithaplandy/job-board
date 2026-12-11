// @vitest-environment jsdom
// Task M fix round 1, B3: the seal every gallery page stands on. No request that could change anything leaves a
// gallery page: fetch, a beacon and a native form post are refused in the browser and recorded; reads go through.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import { AgentHarnessStubs, harnessFetch, mountHarnessFetch } from "./agent/AgentHarnessStubs";
import { GallerySeal, mountBeaconStub } from "./GallerySeal";

const network = vi.fn(async () => new Response("from the network"));
const beacon = vi.fn(() => true);
let warn: MockInstance<typeof console.warn>;
const originalFetch = window.fetch;

beforeEach(() => {
  network.mockClear();
  beacon.mockClear();
  window.fetch = network as unknown as typeof fetch;
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, writable: true, value: beacon });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  window.fetch = originalFetch;
  delete (navigator as { sendBeacon?: unknown }).sendBeacon;
  warn.mockRestore();
});

const blocked = () => JSON.parse(screen.getByTestId("gallery-blocked").textContent ?? "[]") as Array<{ kind: string; method?: string; url: string; serverAction?: boolean }>;
const warned = () => warn.mock.calls.map((call) => String(call[0]));

describe("GallerySeal", () => {
  test("a fetch that is not a GET or a HEAD is refused, recorded and said aloud; it never reaches the network", async () => {
    render(<GallerySeal>page</GallerySeal>);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      await expect(fetch("/api/board-filters", { method, body: "{}" })).rejects.toThrow(`The gallery refused ${method} /api/board-filters`);
    }
    await expect(fetch(new Request("http://localhost/api/agent", { method: "POST", body: "{}" }))).rejects.toThrow("The gallery refused POST /api/agent");
    expect(network).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(blocked().map((b) => `${b.method} ${new URL(b.url).pathname}`)).toEqual([
      "POST /api/board-filters", "PUT /api/board-filters", "PATCH /api/board-filters", "DELETE /api/board-filters", "POST /api/agent",
    ]));
    expect(warned()).toContain("The gallery refused POST /api/board-filters");
  });

  test("a server action (a POST with a Next-Action header) is refused and named as one", async () => {
    render(<GallerySeal>page</GallerySeal>);
    await expect(fetch("/ui-gallery/states/workspaces-empty", { method: "POST", headers: { "Next-Action": "abc123" }, body: "[]" })).rejects.toThrow("The gallery refused POST");
    expect(network).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(blocked()).toEqual([expect.objectContaining({ kind: "request", method: "POST", serverAction: true })]));
    expect(warned()).toEqual(["The gallery refused POST /ui-gallery/states/workspaces-empty (a server action)"]);
  });

  test("a GET and a HEAD go through to the network", async () => {
    render(<GallerySeal>page</GallerySeal>);
    expect(await (await fetch("/api/jobs/1")).text()).toBe("from the network");
    await fetch("/api/jobs/1", { method: "HEAD" });
    await fetch("/api/jobs/1", { method: "get" });
    expect(network).toHaveBeenCalledTimes(3);
    expect(blocked()).toEqual([]);
  });

  test("a beacon is refused (false, as a beacon the browser could not queue) unless a harness answers it", async () => {
    render(<GallerySeal>page</GallerySeal>);
    expect(navigator.sendBeacon("/api/board-filters", "{}")).toBe(false);
    expect(beacon).not.toHaveBeenCalled();
    expect(warned()).toEqual(["The gallery refused POST /api/board-filters (a beacon)"]);
    await vi.waitFor(() => expect(blocked()).toHaveLength(1));

    const taken: string[] = [];
    const unmount = mountBeaconStub((url, data) => url.pathname === "/api/board-filters" && (taken.push(String(data)), true));
    expect(navigator.sendBeacon("/api/board-filters", "saved")).toBe(true);
    expect(navigator.sendBeacon("/api/other", "x")).toBe(false);
    expect(taken).toEqual(["saved"]);
    unmount();
    expect(navigator.sendBeacon("/api/board-filters", "again")).toBe(false);
    expect(taken).toEqual(["saved"]);
    expect(beacon).not.toHaveBeenCalled();
  });

  test("a form that would post natively is stopped and recorded; a GET form, and a form its own handler prevented, are left alone", async () => {
    render(
      <GallerySeal>
        <form data-testid="signout" method="post" action="/auth/signout" />
        <form data-testid="search" method="get" action="/shortlist" />
        <form data-testid="handled" method="post" action="/somewhere" onSubmit={(event) => event.preventDefault()} />
      </GallerySeal>,
    );
    const submit = (testId: string) => {
      const event = new Event("submit", { bubbles: true, cancelable: true });
      screen.getByTestId(testId).dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(submit("signout"), "the native post is prevented").toBe(true);
    expect(submit("search"), "a GET form navigates as it would").toBe(false);
    expect(submit("handled")).toBe(true);
    await vi.waitFor(() => expect(blocked().map((b) => `${b.method} ${new URL(b.url).pathname}`)).toEqual(["POST /auth/signout"]));
    expect(warned()).toEqual(["The gallery refused POST /auth/signout (a form)"]);
  });

  test("unmounted, the page's own fetch and sendBeacon are back and forms are no longer watched", () => {
    const { unmount } = render(<GallerySeal>page</GallerySeal>);
    expect(window.fetch).not.toBe(network);
    expect(navigator.sendBeacon).not.toBe(beacon);
    unmount();
    expect(window.fetch).toBe(network);
    expect(navigator.sendBeacon).toBe(beacon);
    const form = document.body.appendChild(Object.assign(document.createElement("form"), { method: "post" }));
    const event = new Event("submit", { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    form.remove();
  });
});

// A page's effects run before its layout's, so the harness under the seal installs its fetch FIRST. The seal still
// goes under it: the harness's answers reach the page, and the seal is what is left when the harness goes.
describe("the seal sits under a harness's own answers, whichever mounted first", () => {
  const post = () => fetch("/api/agent", { method: "POST", body: JSON.stringify({ messages: [] }) });

  test("inside the seal (the app's order: the harness's effect runs first), the harness answers its paths and the seal refuses the rest", async () => {
    const { unmount } = render(
      <GallerySeal>
        <AgentHarnessStubs state="agent-page-conversation" fail>harness</AgentHarnessStubs>
      </GallerySeal>,
    );
    // With `fail` the harness answers a send with a 500 of its own: an answer, not a refusal.
    expect((await post()).status).toBe(500);
    await expect(fetch("/api/board-filters", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/board-filters");
    expect(network).not.toHaveBeenCalled();
    unmount();
    expect(window.fetch).toBe(network);
  });

  test("a harness mounted after the seal answers too, and when it unmounts the seal is still there", async () => {
    render(<GallerySeal>page</GallerySeal>);
    const sealed = window.fetch;
    const harness = render(<AgentHarnessStubs state="agent-page-conversation" fail>harness</AgentHarnessStubs>);
    expect((await post()).status).toBe(500);
    harness.unmount();
    expect(window.fetch, "the seal, not the page's own fetch").toBe(sealed);
    await expect(post()).rejects.toThrow("The gallery refused POST /api/agent");
    expect(network).not.toHaveBeenCalled();
  });

  test("mountHarnessFetch(stub, base) goes under what is mounted, and the original returns after the last", () => {
    const top: typeof fetch = async () => new Response("top");
    const base: typeof fetch = async () => new Response("base");
    const unmountTop = mountHarnessFetch(top);
    const unmountBase = mountHarnessFetch(base, true);
    expect(window.fetch, "the harness stays on top").toBe(top);
    unmountTop();
    expect(window.fetch, "the base is what is left").toBe(base);
    unmountBase();
    expect(window.fetch).toBe(network);

    const unmountBase2 = mountHarnessFetch(base, true);
    expect(window.fetch, "alone, the base answers").toBe(base);
    const unmountTop2 = mountHarnessFetch(top);
    expect(window.fetch).toBe(top);
    unmountBase2();
    expect(window.fetch, "the harness is still mounted").toBe(top);
    unmountTop2();
    expect(window.fetch).toBe(network);
  });

  test("harnessFetch with no answers stubs nothing: the agent's paths are refused like any other write", async () => {
    const refused: string[] = [];
    const sealed = harnessFetch(network as unknown as typeof fetch, null, (b) => refused.push(`${b.method} ${new URL(b.url).pathname}`));
    await expect(sealed("/api/agent", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/agent");
    await expect(sealed("/api/review/request", { method: "POST" })).rejects.toThrow("The gallery refused");
    expect(await (await sealed("/api/review/request")).text()).toBe("from the network");
    expect(refused).toEqual(["POST /api/agent", "POST /api/review/request"]);
  });
});
