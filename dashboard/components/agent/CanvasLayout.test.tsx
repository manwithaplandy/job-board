// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { UIMessage } from "ai";

const actions = vi.hoisted(() => ({
  confirmIntentAction: vi.fn(),
  describeApprovalAction: vi.fn(),
  describeFrameIntentAction: vi.fn(),
  executeIntentAction: vi.fn(),
  loadSurfaceAction: vi.fn(),
  newThread: vi.fn(),
  reloadSurfaceRowsAction: vi.fn(),
  renameThreadAction: vi.fn(),
  reportSurfaceFailure: vi.fn(),
}));
vi.mock("@/app/actions/agent", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/generation/GenerationToastProvider", () => ({
  useGenerationTracker: () => ({ track: vi.fn() }),
}));

import type { HostChain, HostSurface } from "@/lib/agent/surfaces/host";
import type { ReactiveSurfacePayload } from "@/lib/agent/surfaces/native/schema";
import { gatheredFixture, JOB_A, JOB_B } from "@/lib/agent/surfaces/v1/testFixtures";
import { AgentChat } from "./AgentChat";
import { defaultDisplayMode } from "./useCanvasLayout";

const THREAD = "22222222-2222-4222-8222-222222222222";
const S_REACTIVE = "aaaaaaaa-0000-4000-8000-000000000010";
const S_SANDBOX = "aaaaaaaa-0000-4000-8000-000000000020";

function reactiveSurface(id: string, reactive: ReactiveSurfacePayload): HostSurface {
  return {
    id,
    threadId: THREAD,
    supersedes: null,
    rerenderOf: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    variant: 1,
    view: { kind: "reactive", reactive },
    payload: { variant: 1, title: reactive.title, blocks: [] },
    gathered: gatheredFixture(),
    rows: {},
    degraded: false,
    outcome: "valid",
  };
}

function sandboxSurface(id: string, title: string, displayMode?: "inline" | "canvas"): HostSurface {
  return {
    id,
    threadId: THREAD,
    supersedes: null,
    rerenderOf: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    variant: 3,
    view: { kind: "sandbox", document: { variant: 3, title, html: "<p>Visual</p>", ...(displayMode ? { displayMode } : {}) } },
    payload: { variant: 1, title, blocks: [] },
    gathered: gatheredFixture(),
    rows: {},
    degraded: false,
    outcome: "valid",
  };
}

function presentMessage(surfaceId: string, toolName: "present" | "present_visual" = "present"): UIMessage[] {
  return [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Show me" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: `tool-${toolName}` as const,
          toolCallId: "tc-1",
          state: "output-available" as const,
          input: {},
          output: { surfaceId, variant: toolName === "present_visual" ? 3 : 1, outcome: "valid" },
        } as never,
      ],
      metadata: { status: "complete" },
    },
  ];
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  actions.describeFrameIntentAction.mockReset().mockResolvedValue(null);
  actions.reportSurfaceFailure.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("defaultDisplayMode", () => {
  test("routes ApplicationWorkspace and sandbox displayMode='canvas' to canvas, 2-job TradeoffMatrix to inline", () => {
    const ws = reactiveSurface(S_REACTIVE, {
      variant: 1,
      version: 2,
      title: "Prep Workspace",
      sections: [{ type: "ApplicationWorkspace", jobId: JOB_A }],
    });
    expect(defaultDisplayMode(ws)).toBe("canvas");

    const smallMatrix = reactiveSurface(S_REACTIVE, {
      variant: 1,
      version: 2,
      title: "Top 2",
      sections: [{ type: "TradeoffMatrix", jobIds: [JOB_A, JOB_B] }],
    });
    expect(defaultDisplayMode(smallMatrix)).toBe("inline");

    expect(defaultDisplayMode(sandboxSurface(S_SANDBOX, "Pivot Map", "canvas"))).toBe("canvas");
    expect(defaultDisplayMode(sandboxSurface(S_SANDBOX, "Mini Chart"))).toBe("inline");
  });
});

describe("Contextual Split-Pane Canvas", () => {
  test("on desktop split viewport, opening a reactive view shows CanvasPane and CanvasAnchorCard while preserving lifted state", () => {
    const surface = reactiveSurface(S_REACTIVE, {
      variant: 1,
      version: 2,
      title: "Role Tradeoffs",
      sections: [{ type: "TradeoffMatrix", jobIds: [JOB_A, JOB_B] }],
    });
    const chain: HostChain = { chainId: S_REACTIVE, memberIds: [S_REACTIVE], surface };
    const { container } = render(
      <AgentChat
        threadId={THREAD}
        initialMessages={presentMessage(S_REACTIVE)}
        notice={null}
        surfaces={[chain]}
        fixture={{ splitViewport: true }}
      />,
    );

    // Inline first; tweak the first priority slider to verify state persists into Canvas.
    const inlineSlider = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(inlineSlider).not.toBeNull();
    fireEvent.change(inlineSlider, { target: { value: "90" } });
    expect(inlineSlider.value).toBe("90");

    // Open in Split Canvas.
    fireEvent.click(screen.getByRole("button", { name: "Expand view: Role Tradeoffs" }));
    expect(container.querySelector('.rf-agent-conversation[data-canvas-open="true"]')).not.toBeNull();
    expect(container.querySelector("aside.rf-agent-canvas")).not.toBeNull();
    expect(container.querySelector(".rf-canvas-anchor")).not.toBeNull();
    // Lifted slider value is preserved inside CanvasPane!
    const canvasSlider = container.querySelector<HTMLInputElement>('aside.rf-agent-canvas input[type="range"]')!;
    expect(canvasSlider.value).toBe("90");

    // Closing Canvas returns inline with the same lifted state.
    fireEvent.click(screen.getByRole("button", { name: "Hide canvas pane" }));
    expect(container.querySelector("aside.rf-agent-canvas")).toBeNull();
    expect(container.querySelector<HTMLInputElement>('input[type="range"]')!.value).toBe("90");
  });

  test("on desktop split viewport, docking a sandbox view keeps the exact same iframe element without reparenting", () => {
    const surface = sandboxSurface(S_SANDBOX, "Career Pivot Map");
    const chain: HostChain = { chainId: S_SANDBOX, memberIds: [S_SANDBOX], surface };
    const { container } = render(
      <AgentChat
        threadId={THREAD}
        initialMessages={presentMessage(S_SANDBOX, "present_visual")}
        notice={null}
        surfaces={[chain]}
        fixture={{ splitViewport: true }}
      />,
    );

    const iframeBefore = container.querySelector("iframe.rf-sandbox__frame");
    expect(iframeBefore).not.toBeNull();

    // Open in Split Canvas: iframe stays mounted in the same ViewFrame with data-canvas-docked="true".
    fireEvent.click(screen.getByRole("button", { name: "Expand view: Career Pivot Map" }));
    expect(container.querySelector('.rf-view[data-canvas-docked="true"]')).not.toBeNull();
    expect(container.querySelector("aside.rf-agent-canvas .rf-agent-canvas__sandbox-slot")).not.toBeNull();
    expect(container.querySelector(".rf-canvas-anchor")).not.toBeNull();
    expect(container.querySelector("iframe.rf-sandbox__frame")).toBe(iframeBefore);

    // Close Canvas: still the exact same iframe.
    fireEvent.click(screen.getByRole("button", { name: "Close Career Pivot Map canvas" }));
    expect(container.querySelector('.rf-view[data-canvas-docked="true"]')).toBeNull();
    expect(container.querySelector("iframe.rf-sandbox__frame")).toBe(iframeBefore);
  });

  test("on narrow viewport (< 1100px), Expand opens full-viewport sheet instead of Split Canvas", () => {
    const surface = reactiveSurface(S_REACTIVE, {
      variant: 1,
      version: 2,
      title: "Role Tradeoffs",
      sections: [{ type: "TradeoffMatrix", jobIds: [JOB_A, JOB_B] }],
    });
    const chain: HostChain = { chainId: S_REACTIVE, memberIds: [S_REACTIVE], surface };
    const { container } = render(
      <AgentChat
        threadId={THREAD}
        initialMessages={presentMessage(S_REACTIVE)}
        notice={null}
        surfaces={[chain]}
        fixture={{ splitViewport: false }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Expand view: Role Tradeoffs" }));
    expect(container.querySelector("aside.rf-agent-canvas")).toBeNull();
    expect(container.querySelector('.rf-view[data-expanded="true"]')).not.toBeNull();
  });
});
