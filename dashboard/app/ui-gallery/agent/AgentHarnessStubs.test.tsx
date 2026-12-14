// @vitest-environment jsdom
// Task 10 fix round 2 (A7): the gallery's fetch stub is installed while any harness provider is mounted and the
// page's own fetch is back once none is, whatever order they unmount in.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import type { WorkspaceLoad } from "@/app/actions/agent";
import { useAgentHost, type AgentHost } from "@/components/agent/agentHost";
import { AgentHarnessStubs, mountHarnessFetch } from "./AgentHarnessStubs";

afterEach(cleanup);

for (const order of [
  ["first", "second"],
  ["second", "first"],
] as const) {
  test(`two providers unmounting ${order.join(" then ")} leave the original fetch`, () => {
    const original = window.fetch;
    const first = render(<AgentHarnessStubs state="agent-page-conversation" fail={false}>one</AgentHarnessStubs>);
    expect(window.fetch, "stubbed while one is mounted").not.toBe(original);
    const second = render(<AgentHarnessStubs state="agent-page-conversation" fail>two</AgentHarnessStubs>);
    expect(window.fetch).not.toBe(original);
    const mounted = { first, second };
    mounted[order[0]].unmount();
    expect(window.fetch, "still stubbed while the other is mounted").not.toBe(original);
    mounted[order[1]].unmount();
    expect(window.fetch, "the original once none is mounted").toBe(original);
  });
}

// Fix round 3 (A7): a stub whose installation throws is not recorded, so it never comes back as the "top" stub.
test("an installation that throws leaves no entry: the next provider's cleanup restores the original", () => {
  const original = window.fetch;
  const own = Object.getOwnPropertyDescriptor(window, "fetch");
  let current = original;
  let refuse = true;
  Object.defineProperty(window, "fetch", {
    configurable: true,
    get: () => current,
    set: (f: typeof fetch) => {
      if (refuse) {
        refuse = false;
        throw new Error("fetch is read-only here");
      }
      current = f;
    },
  });
  try {
    const refused: typeof fetch = async () => new Response("refused");
    expect(() => mountHarnessFetch(refused)).toThrow("read-only");
    expect(window.fetch, "nothing was installed").toBe(original);
    const stub: typeof fetch = async () => new Response("stub");
    const unmount = mountHarnessFetch(stub);
    expect(window.fetch).toBe(stub);
    unmount();
    expect(window.fetch, "the original, not the stub that was never installed").toBe(original);
  } finally {
    if (own) Object.defineProperty(window, "fetch", own);
    else Reflect.deleteProperty(window, "fetch");
  }
});

// Fix round 4 (B1): the gallery's workspace reload answers as a successful reload does in production, with the
// state's workspace; it fails (null, the page's "could not be loaded") only with ?fail=1.
describe("fix round 4, B1: the workspace reload stand-in", () => {
  const SHOWN: WorkspaceLoad = { workspace: null, memo: null };
  const loadWith = async (props: { fail: boolean; workspace?: WorkspaceLoad }) => {
    let host: AgentHost | null = null;
    function Grab() {
      host = useAgentHost();
      return null;
    }
    render(
      <AgentHarnessStubs state="agent-page-pane-workspace" {...props}>
        <Grab />
      </AgentHarnessStubs>,
    );
    if (host === null) throw new Error("no host");
    return (host as AgentHost).loadWorkspace("thread-1");
  };
  test("a reload returns the state's workspace", async () => {
    const workspace = { ...SHOWN, memo: null };
    expect(await loadWith({ fail: false, workspace })).toBe(workspace);
  });
  test("a state with no workspace reloads to none, which is not a failure", async () => {
    expect(await loadWith({ fail: false })).toEqual({ workspace: null, memo: null });
  });
  test("with ?fail=1 the reload fails", async () => {
    expect(await loadWith({ fail: true, workspace: SHOWN })).toBeNull();
  });
});
