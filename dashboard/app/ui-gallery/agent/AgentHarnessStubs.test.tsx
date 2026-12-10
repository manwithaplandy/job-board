// @vitest-environment jsdom
// Task 10 fix round 2 (A7): the gallery's fetch stub is installed while any harness provider is mounted and the
// page's own fetch is back once none is, whatever order they unmount in.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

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
