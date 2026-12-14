// @vitest-environment jsdom
// The agent page's frame inside AppShell (Task 10 carried item): AppShell renders the page's one
// <main>, so the agent frame draws none of its own, and the thread list is the one navigation.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@/app/actions/agent", () => ({ newThread: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import { AgentPageView } from "./AgentPageView";

afterEach(cleanup);

test("the agent frame renders no main landmark of its own (AppShell holds the page's one main)", () => {
  const { container } = render(
    <AgentPageView badge={null} threads={[{ id: "t1", title: "A thread" }]} currentId="t1" notFound={false} activity={null}>
      <p>The conversation</p>
    </AgentPageView>,
  );
  expect(container.querySelector("main")).toBeNull();
  expect(screen.queryByRole("main")).toBeNull();
  expect(screen.getByRole("navigation", { name: "Conversations" })).toBeTruthy();
  expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Agent"]);
});
