// @vitest-environment jsdom
// The view frame (spec 08 S5; spec 10 plan Task 1.5): the chrome of a stored view inside a
// workspace element, with hostActions, the requests portal, and iframe non-reparenting.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef, useContext } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({ describeFrameIntentAction: vi.fn(), reportSurfaceFailure: vi.fn() }));
vi.mock("@/app/actions/agent", () => actions);

import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import { gatheredFixture } from "@/lib/agent/surfaces/v1/testFixtures";
import { everyNodePayload } from "@/lib/agent/surfaces/v2/testFixtures";
import { SandboxFrame, type SandboxFrameServer } from "./sandbox/SandboxFrame";
import { DEGRADED_CAPTION, sandboxChain, withBlocksView } from "./SurfaceHost";
import { ViewFrame, type ViewFrameProps } from "./ViewFrame";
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

function frame(shown: HostSurface, extra: Partial<ViewFrameProps> = {}) {
  return <ViewFrame surface={shown} onIntent={vi.fn()} onPrepSettled={vi.fn()} {...extra} />;
}

const original = (): HostSurface => surface(S1, 1, "Original view");
const section = (c: HTMLElement) => c.querySelector<HTMLElement>("section[data-view]");

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  actions.describeFrameIntentAction.mockReset();
  actions.reportSurfaceFailure.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("the title is the payload's title, labels the section, and falls back to View", () => {
  const { container, unmount } = render(frame(surface(S1, 1, "Top matches")));
  const s = section(container)!;
  expect(s.getAttribute("aria-label")).toBe("View: Top matches");
  expect(s.getAttribute("data-variant")).toBe("1");
  const title = screen.getByRole("heading", { level: 3, name: "Top matches" });
  expect(title.getAttribute("data-view-part")).toBe("title");
  expect(title.getAttribute("tabindex")).toBe("-1");
  expect(screen.queryByText("Generated view")).toBeNull();
  expect(screen.queryByText(DEGRADED_CAPTION)).toBeNull();
  unmount();

  const untitled = surface(S1, 1, "x");
  untitled.payload = { variant: 1, blocks: [{ type: "Callout", tone: "info", text: "No title here" }] };
  const again = render(frame(untitled));
  expect(section(again.container)!.getAttribute("aria-label")).toBe("View: View");
  expect(screen.getByRole("heading", { level: 3, name: "View" })).toBeTruthy();
});

test.each([1, 2] as const)("a variant %s view has exactly one title heading, the frame's h3 (spec 08 S5, S13)", (variant) => {
  const { container } = render(frame(surface(S1, variant, "Two strong matches")));
  const titled = screen.getAllByRole("heading", { name: "Two strong matches" });
  expect(titled).toHaveLength(1);
  expect(titled[0].tagName).toBe("H3");
  expect(titled[0].getAttribute("data-view-part")).toBe("title");
  expect(within(container.querySelector<HTMLElement>('[data-view-part="body"]')!).queryByText("Two strong matches")).toBeNull();
  expect(container.querySelector('[data-view-part="body"] h1, [data-view-part="body"] h2')).toBeNull();
});

test("the header ref reaches the title", () => {
  const ref = createRef<HTMLHeadingElement>();
  render(frame(original(), { headerRef: ref }));
  expect(ref.current?.textContent).toBe("Original view");
});

test("a variant 3 view mounts its iframe with unified chrome and portals its chip into the requests region", async () => {
  actions.describeFrameIntentAction.mockResolvedValue({ label: "Shortlist it", intent: { name: "open", target: "shortlist" }, direct: false });
  const { container } = render(frame(sandboxSurface(S1, "Picks")));
  const s = section(container)!;
  expect(s.getAttribute("data-variant")).toBe("3");
  expect(s.getAttribute("aria-label")).toBe("View: Picks");
  expect(screen.queryByText("Generated view")).toBeNull();
  const requests = container.querySelector('[data-view-part="requests"]')!;
  await waitFor(() => expect(requests.querySelector('[role="region"]')).not.toBeNull());
  expect(container.querySelector('[data-view-part="body"] iframe')).not.toBeNull();
});

test("a variant 3 row stored as its fallback shows the degraded caption", () => {
  const fellBack: HostSurface = { ...surface(S1, 1, "Picks"), variant: 3, outcome: "fallback" };
  render(frame(fellBack));
  expect(screen.getByText(DEGRADED_CAPTION)).toBeTruthy();
});

test("hostActions render as direct host buttons below the view body", () => {
  const onIntent = vi.fn();
  const s: HostSurface = {
    ...sandboxSurface(S1, "Pivot Map"),
    hostActions: [{ label: "Open shortlist", intent: { name: "open", target: "shortlist" } }],
  };
  render(frame(s, { onIntent }));
  const btn = screen.getByRole("button", { name: "Open shortlist" });
  fireEvent.click(btn);
  expect(onIntent).toHaveBeenCalledWith(S1, { name: "open", target: "shortlist" }, "host");
});

test("a frame has no Expand button: the workspace is where a view is seen at size", () => {
  render(frame(original()));
  expect(screen.queryByRole("button", { name: /Expand view|Close expanded view/ })).toBeNull();
});

test("a frame that falls back to blocks keeps its section and shows the caption", () => {
  const sandbox: HostChain = { chainId: S1, memberIds: [S1], surface: sandboxSurface(S1, "Picks") };
  const { container, rerender } = render(frame(sandbox.surface));
  const s = section(container);
  const fellBack = withBlocksView([sandbox], S1)[0];
  rerender(frame(fellBack.surface));
  expect(section(container)).toBe(s);
  expect(screen.getByText(DEGRADED_CAPTION)).toBeTruthy();
});

test("a sandbox frame keeps its iframe element across re-renders and records no failure", () => {
  const report = vi.fn<SandboxFrameServer["report"]>().mockResolvedValue(null);
  const server: SandboxFrameServer = { describe: vi.fn().mockResolvedValue(null), report };
  const s = { id: S1, threadId: THREAD, payload: { variant: 3 as const, title: "Picks", html: "<p>Hi</p>" }, gathered: gatheredFixture(), fallback: { variant: 1 as const, blocks: [] }, rows: {} };
  const view = () => frame(sandboxChain(s).surface, { children: <SandboxFrame surface={s} server={server} onIntent={vi.fn()} /> });
  const { container, rerender } = render(view());
  const iframe = container.querySelector("iframe");
  expect(iframe).not.toBeNull();
  for (let i = 0; i < 3; i++) {
    rerender(view());
    expect(container.querySelector("iframe")).toBe(iframe);
  }
  expect(report).not.toHaveBeenCalled();
});

test("the view host says the frame is not expanded, its Escape does nothing, and it passes the ask through", () => {
  const seen: ViewHost[] = [];
  function Probe() {
    const host = useContext(ViewHostContext);
    if (host) seen.push(host);
    return null;
  }
  const ask = { send: vi.fn(), disabledReason: "Wait for the current reply." };
  const { rerender } = render(frame(original(), { children: <Probe /> }));
  expect(seen.at(-1)?.expanded).toBe(false);
  expect(() => seen.at(-1)?.onEscape()).not.toThrow();
  expect(seen.at(-1)?.ask).toBeNull();
  rerender(frame(original(), { ask, children: <Probe /> }));
  expect(seen.at(-1)?.ask).toBe(ask);
});
