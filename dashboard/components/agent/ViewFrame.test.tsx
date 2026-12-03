// @vitest-environment jsdom
// The view frame (spec 08 S5, updated in Spec 09): unified chrome every chain renders in,
// with Expand/Close, hostActions, requests portal, and iframe non-reparenting.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef, useContext } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({ loadSurfaceAction: vi.fn(), describeFrameIntentAction: vi.fn(), reportSurfaceFailure: vi.fn() }));
vi.mock("@/app/actions/agent", () => actions);

import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import { gatheredFixture } from "@/lib/agent/surfaces/v1/testFixtures";
import { everyNodePayload } from "@/lib/agent/surfaces/v2/testFixtures";
import { SandboxFrame, type SandboxFrameServer } from "./sandbox/SandboxFrame";
import { DEGRADED_CAPTION, sandboxChain, withBlocksView } from "./SurfaceHost";
import { CLOSE_FADE_MS, ViewFrame, type ViewFrameProps } from "./ViewFrame";
import { ViewHostContext, type ViewHost } from "./ViewHostContext";

const THREAD = "22222222-2222-4222-8222-222222222222";
const S1 = "aaaaaaaa-0000-4000-8000-000000000001";

function surface(id: string, variant: 1 | 2, text: string): HostSurface {
  return {
    id,
    threadId: THREAD,
    supersedes: null,
    rerenderOf: null,
    createdAt: "2026-11-25T00:00:00.000Z",
    variant,
    view: variant === 2 ? { kind: "tree", tree: { ...everyNodePayload(), title: text } } : { kind: "blocks" },
    payload: { variant: 1, title: text, blocks: [{ type: "Callout", tone: "info", text: `${text} body` }] },
    gathered: gatheredFixture(),
    rows: {},
    degraded: false,
    outcome: "valid",
  };
}

function sandboxSurface(id: string, title: string): HostSurface {
  return {
    ...surface(id, 1, "Fallback"),
    variant: 3,
    view: { kind: "sandbox", document: { variant: 3, title, html: "<p>Hi</p>" } },
  };
}

const NOOP = () => {};

function frame(chain: HostChain, extra: Partial<ViewFrameProps> = {}) {
  return (
    <ViewFrame
      chain={chain}
      onIntent={vi.fn()}
      onPrepSettled={vi.fn()}
      expanded={false}
      onExpand={NOOP}
      onCollapse={NOOP}
      {...extra}
    />
  );
}

const original = (): HostChain => ({ chainId: S1, memberIds: [S1], surface: surface(S1, 1, "Original view") });
const section = (c: HTMLElement) => c.querySelector<HTMLElement>("section.rf-view");

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  actions.loadSurfaceAction.mockReset();
  actions.describeFrameIntentAction.mockReset();
  actions.reportSurfaceFailure.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("the title is the payload's title, labels the section, and falls back to View", () => {
  const { container, unmount } = render(frame({ chainId: S1, memberIds: [S1], surface: surface(S1, 1, "Top matches") }));
  const s = section(container)!;
  expect(s.getAttribute("aria-label")).toBe("View: Top matches");
  expect(s.getAttribute("data-chain-id")).toBe(S1);
  expect(s.getAttribute("data-variant")).toBe("1");
  const title = screen.getByRole("heading", { level: 3, name: "Top matches" });
  expect(title.className).toContain("rf-view__title");
  expect(title.getAttribute("tabindex")).toBe("-1");
  expect(screen.queryByText("Generated view")).toBeNull();
  expect(screen.queryByText(DEGRADED_CAPTION)).toBeNull();
  unmount();

  const untitled = surface(S1, 1, "x");
  untitled.payload = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "No title here" }] };
  const again = render(frame({ chainId: S1, memberIds: [S1], surface: untitled }));
  expect(section(again.container)!.getAttribute("aria-label")).toBe("View: View");
  expect(screen.getByRole("heading", { level: 3, name: "View" })).toBeTruthy();
});

test.each([1, 2] as const)("a variant %s view has exactly one title heading, the frame's h3 (spec 08 S5, S13)", (variant) => {
  const { container } = render(frame({ chainId: S1, memberIds: [S1], surface: surface(S1, variant, "Two strong matches") }));
  const titled = screen.getAllByRole("heading", { name: "Two strong matches" });
  expect(titled).toHaveLength(1);
  expect(titled[0].tagName).toBe("H3");
  expect(titled[0].className).toContain("rf-view__title");
  expect(container.querySelector(".rf-blocks__title, .rf-tree__title")).toBeNull();
  expect(container.querySelector(".rf-view__body h1, .rf-view__body h2")).toBeNull();
});

test("the header ref reaches the title", () => {
  const ref = createRef<HTMLHeadingElement>();
  render(frame(original(), { headerRef: ref }));
  expect(ref.current?.textContent).toBe("Original view");
});

test("a variant 3 view mounts its iframe with unified chrome and portals its chip into the requests region", async () => {
  actions.describeFrameIntentAction.mockResolvedValue({ label: "Shortlist it", intent: { name: "open", target: "shortlist" }, direct: false });
  const { container } = render(frame({ chainId: S1, memberIds: [S1], surface: sandboxSurface(S1, "Picks") }));
  const s = section(container)!;
  expect(s.getAttribute("data-variant")).toBe("3");
  expect(s.getAttribute("aria-label")).toBe("View: Picks");
  expect(container.querySelector(".rf-view__kind")).toBeNull();
  const requests = container.querySelector(".rf-view__requests")!;
  await waitFor(() => expect(requests.querySelector('[role="region"]')).not.toBeNull());
  expect(container.querySelector(".rf-view__body iframe")).not.toBeNull();
});

test("a variant 3 row stored as its fallback shows the degraded caption", () => {
  const fellBack: HostSurface = { ...surface(S1, 1, "Picks"), variant: 3, outcome: "fallback" };
  render(frame({ chainId: S1, memberIds: [S1], surface: fellBack }));
  expect(screen.getByText(DEGRADED_CAPTION)).toBeTruthy();
});

test("hostActions render as direct host buttons below the view body", () => {
  const onIntent = vi.fn();
  const s: HostSurface = {
    ...sandboxSurface(S1, "Pivot Map"),
    hostActions: [{ label: "Open shortlist", intent: { name: "open", target: "shortlist" } }],
  };
  render(frame({ chainId: S1, memberIds: [S1], surface: s }, { onIntent }));
  const btn = screen.getByRole("button", { name: "Open shortlist" });
  fireEvent.click(btn);
  expect(onIntent).toHaveBeenCalledWith(S1, { name: "open", target: "shortlist" }, "host");
});

describe("expand", () => {
  test("toggling expanded keeps the same section and the same body node", () => {
    const chain = original();
    const { container, rerender } = render(frame(chain));
    const s = section(container);
    const body = container.querySelector(".rf-agent-surface");
    expect(body).not.toBeNull();
    for (const expanded of [true, false, true, false]) {
      rerender(frame(chain, { expanded }));
      expect(section(container)).toBe(s);
      expect(container.querySelector(".rf-agent-surface")).toBe(body);
    }
  });

  test("a sandbox frame keeps its iframe element and records no failure across expand and collapse", () => {
    const report = vi.fn<SandboxFrameServer["report"]>().mockResolvedValue(null);
    const server: SandboxFrameServer = { describe: vi.fn().mockResolvedValue(null), report };
    const s = { id: S1, threadId: THREAD, payload: { variant: 3 as const, title: "Picks", html: "<p>Hi</p>" }, gathered: gatheredFixture(), fallback: { variant: 1 as const, blocks: [] }, rows: {} };
    const chain = sandboxChain(s);
    const view = (expanded: boolean) => frame(chain, { expanded, children: <SandboxFrame surface={s} server={server} onIntent={vi.fn()} /> });
    const { container, rerender } = render(view(false));
    const iframe = container.querySelector("iframe");
    expect(iframe).not.toBeNull();
    for (const expanded of [true, false, true, false, true, false]) {
      rerender(view(expanded));
      expect(container.querySelector("iframe")).toBe(iframe);
    }
    expect(report).not.toHaveBeenCalled();
  });

  test("collapsed: an Expand button and a labelled region; expanded: a Close button and a non-modal dialog", () => {
    const onExpand = vi.fn();
    const onCollapse = vi.fn();
    const chain: HostChain = { chainId: S1, memberIds: [S1], surface: surface(S1, 1, "Top matches") };
    const { container, rerender } = render(frame(chain, { onExpand, onCollapse }));
    const s = section(container)!;
    const expand = screen.getByRole("button", { name: "Expand view: Top matches" });
    expect(expand.textContent).toBe("Expand");
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    expect(s.hasAttribute("data-expanded")).toBe(false);
    expect(s.getAttribute("role")).toBeNull();
    expect(s.getAttribute("aria-modal")).toBeNull();
    expect(s.getAttribute("aria-label")).toBe("View: Top matches");
    fireEvent.click(expand);
    expect(onExpand).toHaveBeenCalledTimes(1);

    rerender(frame(chain, { expanded: true, onExpand, onCollapse }));
    const close = screen.getByRole("button", { name: "Close expanded view" });
    expect(close).toBe(expand);
    expect(close.textContent).toBe("Close");
    expect(close.getAttribute("aria-expanded")).toBe("true");
    expect(s.getAttribute("data-expanded")).toBe("true");
    expect(s.getAttribute("role")).toBe("dialog");
    expect(s.getAttribute("aria-modal")).toBe("false");
    expect(s.getAttribute("aria-label")).toBe("Expanded view: Top matches");
    fireEvent.click(close);
    expect(onCollapse).toHaveBeenCalledTimes(1);
    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  test("focus moves to Close on expand and back to Expand on collapse", () => {
    const chain = original();
    const { rerender } = render(frame(chain));
    const button = screen.getByRole("button", { name: /Expand view/ });
    expect(document.activeElement).not.toBe(button);
    rerender(frame(chain, { expanded: true }));
    expect(document.activeElement).toBe(button);
    (document.activeElement as HTMLElement).blur();
    rerender(frame(chain, { expanded: false }));
    expect(document.activeElement).toBe(button);
  });

  test("a collapse with focus in the view's iframe (Escape pressed in the frame) blurs the iframe and focuses the window first", () => {
    const chain = original();
    const view = (expanded: boolean) => frame(chain, { expanded, children: <iframe title="frame" /> });
    const { container, rerender } = render(view(true));
    const iframe = container.querySelector("iframe")!;
    iframe.focus();
    expect(document.activeElement).toBe(iframe);
    const blur = vi.spyOn(iframe, "blur");
    const focusWindow = vi.spyOn(window, "focus").mockImplementation(() => {});
    rerender(view(false));
    expect(blur).toHaveBeenCalledTimes(1);
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(blur.mock.invocationCallOrder[0]).toBeLessThan(focusWindow.mock.invocationCallOrder[0]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Expand view/ }));
    focusWindow.mockRestore();
  });

  test("with focus already in the page, a collapse neither blurs nor focuses the window", () => {
    const chain = original();
    const { rerender } = render(frame(chain, { expanded: true }));
    const focusWindow = vi.spyOn(window, "focus").mockImplementation(() => {});
    rerender(frame(chain, { expanded: false }));
    expect(focusWindow).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Expand view/ }));
    focusWindow.mockRestore();
  });

  test("a frame mounted expanded takes focus only when nothing else has it", () => {
    const outside = document.createElement("input");
    document.body.appendChild(outside);
    outside.focus();
    const first = render(frame(original(), { expanded: true }));
    expect(document.activeElement).toBe(outside);
    first.unmount();
    outside.remove();
    render(frame(original(), { expanded: true }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close expanded view" }));
  });

  test("a frame that falls back to blocks while expanded stays expanded and shows the caption", () => {
    const sandbox: HostChain = { chainId: S1, memberIds: [S1], surface: sandboxSurface(S1, "Picks") };
    const { container, rerender } = render(frame(sandbox, { expanded: true }));
    const s = section(container);
    const fellBack = withBlocksView([sandbox], S1)[0];
    rerender(frame(fellBack, { expanded: true }));
    expect(section(container)).toBe(s);
    expect(s?.getAttribute("data-expanded")).toBe("true");
    expect(screen.getByText(DEGRADED_CAPTION)).toBeTruthy();
  });

  test("the view host tells the renderer whether the frame is expanded, and its Escape collapses only then", () => {
    const onCollapse = vi.fn();
    const seen: ViewHost[] = [];
    function Probe() {
      const host = useContext(ViewHostContext);
      if (host) seen.push(host);
      return null;
    }
    const chain = original();
    const { rerender } = render(frame(chain, { onCollapse, children: <Probe /> }));
    expect(seen.at(-1)?.expanded).toBe(false);
    seen.at(-1)?.onEscape();
    expect(onCollapse).not.toHaveBeenCalled();
    rerender(frame(chain, { expanded: true, onCollapse, children: <Probe /> }));
    expect(seen.at(-1)?.expanded).toBe(true);
    seen.at(-1)?.onEscape();
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  test("with onEscape (the page's gated Escape), the host's Escape calls it, not onCollapse", () => {
    const onCollapse = vi.fn();
    const onEscape = vi.fn();
    const seen: ViewHost[] = [];
    function Probe() {
      const host = useContext(ViewHostContext);
      if (host) seen.push(host);
      return null;
    }
    const chain = original();
    const { rerender } = render(frame(chain, { onCollapse, onEscape, children: <Probe /> }));
    seen.at(-1)?.onEscape();
    expect(onEscape).not.toHaveBeenCalled();
    rerender(frame(chain, { expanded: true, onCollapse, onEscape, children: <Probe /> }));
    seen.at(-1)?.onEscape();
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(onCollapse).not.toHaveBeenCalled();
  });

  test("the view host passes the ask prop through to the renderer, and null without one", () => {
    const seen: ViewHost[] = [];
    function Probe() {
      const host = useContext(ViewHostContext);
      if (host) seen.push(host);
      return null;
    }
    const chain = original();
    const ask = { send: vi.fn(), disabledReason: "Wait for the current reply." };
    const { rerender } = render(frame(chain, { children: <Probe /> }));
    expect(seen.at(-1)?.ask).toBeNull();
    rerender(frame(chain, { ask, children: <Probe /> }));
    expect(seen.at(-1)?.ask).toBe(ask);
  });

  describe("the fade", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    test("fades in on expand and out on collapse, keeping the closing layout only for the fade; focus moves at once", () => {
      vi.useFakeTimers();
      const chain = original();
      const { container, rerender } = render(frame(chain));
      const s = section(container)!;
      expect(s.hasAttribute("data-fade")).toBe(false);
      rerender(frame(chain, { expanded: true }));
      expect(s.getAttribute("data-fade")).toBe("open");
      rerender(frame(chain, { expanded: false }));
      expect(s.getAttribute("data-fade")).toBe("close");
      expect(s.hasAttribute("data-expanded")).toBe(false);
      expect(s.getAttribute("role")).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /Expand view/ }));
      act(() => void vi.advanceTimersByTime(CLOSE_FADE_MS));
      expect(s.hasAttribute("data-fade")).toBe(false);
      expect(section(container)).toBe(s);
    });

    test("expanding again during the close fade fades in, and the old timer does not clear it", () => {
      vi.useFakeTimers();
      const chain = original();
      const { container, rerender } = render(frame(chain, { expanded: true }));
      const s = section(container)!;
      rerender(frame(chain, { expanded: false }));
      expect(s.getAttribute("data-fade")).toBe("close");
      rerender(frame(chain, { expanded: true }));
      expect(s.getAttribute("data-fade")).toBe("open");
      act(() => void vi.advanceTimersByTime(CLOSE_FADE_MS * 2));
      expect(s.getAttribute("data-fade")).toBe("open");
      expect(s.getAttribute("data-expanded")).toBe("true");
    });

    test("a frame mounted already expanded does not replay the open fade", () => {
      const { container } = render(frame(original(), { expanded: true }));
      expect(section(container)!.getAttribute("data-expanded")).toBe("true");
      expect(section(container)!.hasAttribute("data-fade")).toBe(false);
    });

    test("under prefers-reduced-motion a collapse has no close fade", () => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)", media: query, addEventListener() {}, removeEventListener() {} }));
      const chain = original();
      const { container, rerender } = render(frame(chain, { expanded: true }));
      const s = section(container)!;
      rerender(frame(chain, { expanded: false }));
      expect(s.hasAttribute("data-fade")).toBe(false);
      expect(s.hasAttribute("data-expanded")).toBe(false);
    });
  });
});
