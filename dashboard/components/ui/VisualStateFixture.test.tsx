// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { VISUAL_STATE_KEYS, VisualStateFixture } from "./VisualStateFixture";
import { AGENT_PAGE_FIXTURE_STATES } from "@/components/agent/agentPageFixtureStates";
import { LONG_CONTENT } from "@/components/rolefit/VisualBoardState";
import { VISUAL_ROUTES } from "@/tests/visual/routes";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => "/ui-gallery/states/long-content" }));

// The server actions the shortlist board calls when nothing stands in for them.
const shortlistActions = vi.hoisted(() => ({ refreshSuggestedAction: vi.fn(async () => 0), setShortlistStateAction: vi.fn(async () => {}) }));
vi.mock("@/app/actions/shortlist", () => shortlistActions);
const agentActions = vi.hoisted(() => ({ undoAgentAction: vi.fn(async () => ({ ok: true as const })) }));
vi.mock("@/app/actions/agent", async (original) => ({ ...(await original<typeof import("@/app/actions/agent")>()), ...agentActions }));

afterEach(() => {
  cleanup();
  shortlistActions.refreshSuggestedAction.mockClear();
  agentActions.undoAgentAction.mockClear();
});

// Task M fix round 1, B1 and B2: a state page draws live production components, and a signed-in visitor can open
// it. Every state is drawn inside stand-ins for what those components call (app/ui-gallery/states/StateStubs.tsx).
describe("every gallery state stands on stubs", () => {
  const posted = () => JSON.parse(screen.getByTestId("posted").textContent ?? "[]") as Array<{ name: string; args: unknown[] }>;

  test("workspaces-empty: Refresh suggestions is answered by the stand-in, not the server action", async () => {
    render(<VisualStateFixture state="workspaces-empty" />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh suggestions" }));
    await vi.waitFor(() => expect(posted()).toEqual([{ name: "refreshSuggested", args: [] }]));
    expect(shortlistActions.refreshSuggestedAction).not.toHaveBeenCalled();
  });

  test("workspaces-agent-marker: the agent's Undo is answered by the stand-in, not the server action", async () => {
    // Past the double-press window of the press in the test before (ArmedButton's guard is page-wide).
    await new Promise((done) => setTimeout(done, 450));
    render(<VisualStateFixture state="workspaces-agent-marker" />);
    fireEvent.click(screen.getAllByRole("button", { name: /^Undo/ })[0]);
    await vi.waitFor(() => expect(posted().map((p) => p.name)).toEqual(["undoAgent"]));
    expect(agentActions.undoAgentAction).not.toHaveBeenCalled();
  });

  test("agent-empty: while the state is mounted a send to /api/agent is answered in the browser, and other writes are refused", async () => {
    const network = vi.fn(async () => new Response("from the network"));
    const before = window.fetch;
    window.fetch = network as unknown as typeof fetch;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const view = render(<VisualStateFixture state="agent-empty" />);
      const reply = await fetch("/api/agent", { method: "POST", body: JSON.stringify({ messages: [] }) });
      expect(reply.headers.get("content-type")).toContain("text/event-stream");
      await reply.body?.cancel();
      await expect(fetch("/api/documents/generate", { method: "POST" })).rejects.toThrow("The gallery refused POST /api/documents/generate");
      expect(network).not.toHaveBeenCalled();
      view.unmount();
      expect(window.fetch).toBe(network);
    } finally {
      window.fetch = before;
      warn.mockRestore();
    }
  });

  test("every state key is drawn inside the stubs: the workspace record and the agent harness's records are on the page", () => {
    for (const state of [...VISUAL_STATE_KEYS, ...AGENT_PAGE_FIXTURE_STATES]) {
      const view = render(<VisualStateFixture state={state} />);
      expect(view.queryByTestId("posted"), state).not.toBeNull();
      expect(view.queryByTestId("agent-harness-posted"), state).not.toBeNull();
      expect(view.queryByTestId("agent-harness-blocked"), state).not.toBeNull();
      view.unmount();
    }
  });
});

describe("the long-content gallery state", () => {
  test("renders the long title and the long company, in a job card and a job detail", () => {
    render(<VisualStateFixture state="long-content" />);
    expect(LONG_CONTENT).toEqual({
      title: "Principal Staff Software Engineer, Developer Infrastructure and Build Systems (Platform)",
      company: "Consolidated International Holdings Group",
    });
    // The card and the detail both show the title and the company (the card's own text is a visually truncated line).
    expect(screen.getAllByText(LONG_CONTENT.title, { exact: false }).length, "the title: card and detail").toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(LONG_CONTENT.company, { exact: false }).length, "the company: card and detail").toBeGreaterThanOrEqual(2);
  });

  // Task M fix round 1, D7: what the public board's detail pane shows, and no action of the state's own.
  test("shows the detail pane's secondary Apply and no main-fill action, inside one main landmark", () => {
    const { container } = render(<VisualStateFixture state="long-content" />);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(container.querySelector('[data-visual-state="long-content"]')).not.toBeNull();
    expect(screen.getByRole("link", { name: "Apply" }).getAttribute("data-variant")).toBe("secondary");
    expect(screen.queryByRole("button", { name: /Generate a tailored/ })).toBeNull();
    expect(container.querySelector('[data-visual-state="long-content"] [data-variant="primary"]')).toBeNull();
    expect(screen.queryByRole("button", { name: /Prefill application/ })).toBeNull();
  });

  test("is in the visual inventory, served at /ui-gallery/states/long-content", () => {
    const route = VISUAL_ROUTES.find((entry) => entry.state === "long-content");
    expect(route?.path).toBe("/ui-gallery/states/long-content");
    expect(route?.access).toBe("public");
    expect(route?.fixtureFor).toBe("board");
  });

  test("an unknown state is named, not drawn", () => {
    render(<VisualStateFixture state="no-such-state" />);
    expect(within(document.body).getByText("no-such-state")).not.toBeNull();
  });
});
