// @vitest-environment jsdom
// Task M fix round 1, B3: the seal every gallery page stands on. No request that could change anything leaves a
// gallery page: fetch, a beacon and a native form post are refused in the browser and recorded; reads go through.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import { AgentHarnessStubs, harnessFetch, mountHarnessFetch } from "./agent/AgentHarnessStubs";
import { ResumeUploadField } from "@/components/rolefit/ResumeUploadField";
import { GALLERY_EXTRACTED_RESUME, GallerySeal, mountBeaconStub, useGalleryAnswers, useGenerationsStandIn, useResumeExtractStandIn } from "./GallerySeal";
import { parseGenerationJobList } from "@/lib/generationJobCodec";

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

  // Task M fix round 2, A1: a read of a route handler is a request to production too (GET /api/board-filters reads
  // the visitor's own saved filters with their credentials; GET /api/jobs/<id> records a payload's use). What no
  // stand-in answers is refused whatever its method.
  test("a read of /api/** that no stand-in answers is refused, recorded and said aloud, whatever its method", async () => {
    render(<GallerySeal>page</GallerySeal>);
    await expect(fetch("/api/jobs/1")).rejects.toThrow("The gallery refused GET /api/jobs/1");
    await expect(fetch("/api/jobs/1", { method: "HEAD" })).rejects.toThrow("The gallery refused HEAD /api/jobs/1");
    await expect(fetch("/api/board-filters", { method: "get", credentials: "same-origin" })).rejects.toThrow("The gallery refused GET /api/board-filters");
    await expect(fetch(new Request(new URL("/api/generations?x=1", window.location.href)))).rejects.toThrow("The gallery refused GET /api/generations");
    await expect(fetch("/api")).rejects.toThrow("The gallery refused GET /api");
    expect(network).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(blocked().map((b) => `${b.method} ${new URL(b.url).pathname}`)).toEqual([
      "GET /api/jobs/1", "HEAD /api/jobs/1", "GET /api/board-filters", "GET /api/generations", "GET /api",
    ]));
    expect(warned()).toEqual([
      "The gallery refused GET /api/jobs/1", "The gallery refused HEAD /api/jobs/1", "The gallery refused GET /api/board-filters",
      "The gallery refused GET /api/generations", "The gallery refused GET /api",
    ]);
  });

  test("a GET that is not for a route handler goes through: a gallery page, a framework asset, /_next/**, a path that only starts like /api, another origin", async () => {
    render(<GallerySeal>page</GallerySeal>);
    expect(await (await fetch("/ui-gallery/board?_rsc=abc", { headers: { RSC: "1" } })).text()).toBe("from the network");
    await fetch("/_next/static/chunks/app.js");
    await fetch("/_next/image?url=%2Fapi%2Fx&w=64&q=75");
    await fetch("/favicon.ico", { method: "HEAD" });
    await fetch("/apiary");
    await fetch("https://elsewhere.example/api/jobs/1");
    expect(network).toHaveBeenCalledTimes(6);
    expect(blocked()).toEqual([]);
    expect(warned()).toEqual([]);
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

  test("a native GET is stopped for a route handler, including a submitter's override", async () => {
    render(
      <GallerySeal>
        <form data-testid="api" action="/api/board-filters" />
        <form data-testid="page" action="/shortlist" method="post">
          <button type="submit" formAction="/api/jobs/probe" formMethod="get">Read job</button>
        </form>
      </GallerySeal>,
    );
    expect(fireEvent.submit(screen.getByTestId("api"))).toBe(false);
    const submitter = screen.getByText("Read job");
    const event = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter });
    expect(fireEvent(screen.getByTestId("page"), event)).toBe(false);
    expect(blocked().map((b) => [b.method, new URL(b.url).pathname])).toEqual([["GET", "/api/board-filters"], ["GET", "/api/jobs/probe"]]);
  });

  test("a form that would post natively is stopped and recorded; a GET for a page, and a form its own handler prevented, are left alone", async () => {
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
    // Fix round 2, A1: nor is the read of one passed on.
    await expect(sealed("/api/review/request")).rejects.toThrow("The gallery refused GET /api/review/request");
    expect(await (await sealed("/ui-gallery/agent")).text()).toBe("from the network");
    expect(refused).toEqual(["POST /api/agent", "POST /api/review/request", "GET /api/review/request"]);
  });
});

// Task M fix round 1, a second correction to B3. The résumé field posts a file to /api/resume/extract the moment it
// is chosen (its own fetch). A gallery page that draws the field answers that itself; with no stand-in the seal
// refuses it, which is what the sweep found on /ui-gallery/profile-forms?form=resume and /ui-gallery/theme-proof.
describe("the résumé field on a gallery page", () => {
  const sent: string[][][] = [];
  const extracted: string[] = [];
  function Field({ standIn, fail = false }: { standIn: boolean; fail?: boolean }) {
    return standIn ? <Answered fail={fail} /> : <ResumeUploadField onExtracted={(markdown) => extracted.push(markdown)} />;
  }
  function Answered({ fail }: { fail: boolean }) {
    useResumeExtractStandIn((fields) => sent.push(fields), fail);
    return <ResumeUploadField onExtracted={(markdown) => extracted.push(markdown)} />;
  }
  const choose = () => fireEvent.change(screen.getByLabelText("Upload PDF"), { target: { files: [new File(["pdf"], "cv.pdf", { type: "application/pdf" })] } });
  beforeEach(() => {
    sent.length = 0;
    extracted.length = 0;
  });

  test("with the stand-in, a chosen file is answered in the browser: the field is given the gallery's text, the harness is told what was sent, and nothing reaches the seal or the network", async () => {
    render(<GallerySeal><Field standIn /></GallerySeal>);
    choose();
    expect(await screen.findByText("Extracted — review the text below, then Save.")).toBeTruthy();
    expect(extracted).toEqual([GALLERY_EXTRACTED_RESUME]);
    expect(sent).toEqual([[["file", "cv.pdf", "application/pdf", "3"]]]);
    expect(network).not.toHaveBeenCalled();
    expect(blocked()).toEqual([]);
    expect(warned()).toEqual([]);
  });

  test("with `fail` the stand-in answers as the route does for a file it cannot read, and the field says so", async () => {
    render(<GallerySeal><Field standIn fail /></GallerySeal>);
    choose();
    expect(await screen.findByText(/Couldn't read that file/)).toBeTruthy();
    expect(extracted).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(network).not.toHaveBeenCalled();
    expect(blocked()).toEqual([]);
  });

  test("the stand-in answers that one route: any other write still meets the seal", async () => {
    render(<GallerySeal><Field standIn /></GallerySeal>);
    await expect(fetch("/api/resume/other", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/resume/other");
    // A GET is not the stand-in's, and since fix round 2 (A1) a read of a route handler is nobody's to pass on.
    await expect(fetch("/api/resume/extract")).rejects.toThrow("The gallery refused GET /api/resume/extract");
    expect(network).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  test("with no stand-in the seal refuses the upload, and nothing leaves the page", async () => {
    render(<GallerySeal><Field standIn={false} /></GallerySeal>);
    choose();
    expect(await screen.findByText(/Couldn't read that file/)).toBeTruthy();
    expect(network).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(blocked().map((b) => `${b.method} ${new URL(b.url).pathname}`)).toEqual(["POST /api/resume/extract"]));
  });
});

// A harness can hold more than one stand-in (the profile forms' harness answers the two Stripe routes and the résumé
// extract). Only the last one mounted used to answer: what it did not take went straight to the seal, so the
// earlier stand-in's routes were refused (seen as the billing buttons failing once the résumé stand-in was added).
describe("two stand-ins on one page", () => {
  function Answers({ path, body }: { path: string; body: string }) {
    useGalleryAnswers(({ url, method }) => (method === "POST" && url.pathname === path ? new Response(body) : null));
    return null;
  }
  const post = async (path: string) => (await fetch(path, { method: "POST" })).text();

  test("each answers its own route, whichever mounted last, and the seal takes what neither answers", async () => {
    render(
      <GallerySeal>
        <Answers path="/api/one" body="one" />
        <Answers path="/api/two" body="two" />
      </GallerySeal>,
    );
    expect(await post("/api/one")).toBe("one");
    expect(await post("/api/two")).toBe("two");
    await expect(fetch("/api/three", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/three");
    expect(network).not.toHaveBeenCalled();
    expect(warned()).toEqual(["The gallery refused POST /api/three"]);
    await vi.waitFor(() => expect(blocked().map((b) => [b.method, new URL(b.url).pathname])).toEqual([["POST", "/api/three"]]));
  });

  test("when two would answer the same request, the one mounted last does", async () => {
    render(
      <GallerySeal>
        <Answers path="/api/one" body="first" />
        <Answers path="/api/one" body="second" />
      </GallerySeal>,
    );
    expect(await post("/api/one")).toBe("second");
  });

  test("one unmounts and the other goes on answering; both gone, the seal is what is left, and then the page's own fetch", async () => {
    const seal = render(<GallerySeal>page</GallerySeal>);
    const one = render(<Answers path="/api/one" body="one" />);
    const two = render(<Answers path="/api/two" body="two" />);
    two.unmount();
    expect(await post("/api/one")).toBe("one");
    await expect(fetch("/api/two", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/two");
    one.unmount();
    await expect(fetch("/api/one", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/one");
    seal.unmount();
    expect(window.fetch).toBe(network);
  });
});

// Task M fix round 2, A1. The root layout's generation provider polls GET /api/generations while a generation it was
// told of is pending. A gallery page whose stand-in "starts" one (the shortlist's Generate buttons) sets that poll
// going; with the seal refusing reads of route handlers, the sweep found it on three workspace pages.
describe("the generation poll on a gallery page", () => {
  function Page({ standIn }: { standIn: boolean }) {
    return standIn ? <WithStandIn /> : null;
  }
  function WithStandIn() {
    useGenerationsStandIn();
    return null;
  }

  test("with the stand-in the poll is answered in the browser: nothing is running, and nothing reaches the seal or the network", async () => {
    render(<GallerySeal><Page standIn /></GallerySeal>);
    const res = await fetch("/api/generations", { cache: "no-store", redirect: "manual" });
    expect(res.ok).toBe(true);
    const body: unknown = await res.json();
    expect(body).toEqual({ generations: [] });
    expect(parseGenerationJobList(body)).toEqual([]);
    expect(network).not.toHaveBeenCalled();
    expect(blocked()).toEqual([]);
    expect(warned()).toEqual([]);
  });

  test("it answers that read only: a write to the same path, and any other read, still meet the seal", async () => {
    render(<GallerySeal><Page standIn /></GallerySeal>);
    await expect(fetch("/api/generations", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/generations");
    await expect(fetch("/api/generations/1")).rejects.toThrow("The gallery refused GET /api/generations/1");
    expect(network).not.toHaveBeenCalled();
  });

  test("with no stand-in the seal refuses the poll", async () => {
    render(<GallerySeal><Page standIn={false} /></GallerySeal>);
    await expect(fetch("/api/generations")).rejects.toThrow("The gallery refused GET /api/generations");
    expect(network).not.toHaveBeenCalled();
  });
});
