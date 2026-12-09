// @vitest-environment jsdom
// Task 10 fix round 1 (B4, a ruling): the assistant's code blocks scroll sideways inside their own box, as the old
// page did; they do not wrap. Astryx Markdown draws its own code block wrapped, so AgentMarkdown draws each fence
// itself with Astryx CodeBlock, unwrapped: CodeBlock's viewport is then the scroller (a named group that takes Tab
// while it overflows, with the theme's ring). jsdom cannot lay out, so this checks what CodeBlock is asked for; the
// browser spec checks the scrolling, the one-line long line, the tab stop and the ring.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const codeBlocks = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@astryxdesign/core/CodeBlock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@astryxdesign/core/CodeBlock")>();
  return {
    ...actual,
    CodeBlock: (props: Parameters<typeof actual.CodeBlock>[0]) => {
      codeBlocks.push({ ...props });
      return <actual.CodeBlock {...props} />;
    },
  };
});

import { AgentMarkdown } from "./AgentMarkdown";

afterEach(() => {
  cleanup();
  codeBlocks.length = 0;
});

const LONG_LINE = "export function rankMatches(jobs: Job[], weights: Weights): Job[] { return [...jobs].sort((a, b) => score(b, weights) - score(a, weights)); }";

test("a fenced block is drawn by CodeBlock unwrapped, with its exact code and language", () => {
  const { container } = render(<AgentMarkdown text={"Ranking:\n\n```ts\n" + LONG_LINE + "\n```"} />);
  expect(codeBlocks).toHaveLength(1);
  expect(codeBlocks[0].isWrapped ?? false).toBe(false);
  expect(codeBlocks[0].code).toBe(LONG_LINE);
  expect(codeBlocks[0].language).toBe("ts");
  // Inside the agent's own wrapper (its block spacing), with CodeBlock's named scroll viewport.
  const wrapper = container.querySelector(".agent-markdown__code");
  expect(wrapper).not.toBeNull();
  expect(wrapper?.querySelector('[role="group"][aria-label="ts"]')).not.toBeNull();
});
