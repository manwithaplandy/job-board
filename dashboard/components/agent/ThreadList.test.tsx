// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// The list's host is the real page's (server actions and the Next router) unless one is provided; only its links' hrefs matter here.
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/actions/agent", () => ({}));

import { ThreadList } from "./ThreadList";

// Task M fix round 1, D9: every conversation in the sidebar drew its title a second time, in a tooltip over the row
// above, whenever the pointer rested on it or keyboard focus reached it, whether or not the title was cut. Tabbing
// down the list left several of them on screen at once (the "ghost labels" of the live check's screenshot). A title
// that fits is drawn once. One that is cut is shown in full beside the list. Whether a title is cut is layout, and
// keyboard focus is the browser's, so the cut title, Tab and the placement are in tests/theme/agent.spec.ts; here
// every title fits, and the pointer is the case jsdom can make.

const THREADS = [
  { id: "a1", title: "What are some jobs that would be interesting as a slight career pivot for me, given my platform background?" },
  { id: "a2", title: "Compare Acme and Globex" },
  { id: "a3", title: "Prep my Acme application" },
];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const tooltips = () => [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent);

describe("a conversation's title that fits its row is drawn once", () => {
  test("the pointer resting on a row draws no tooltip", async () => {
    vi.useFakeTimers();
    render(<ThreadList threads={THREADS} currentId="a2" />);
    for (const { title } of THREADS) {
      const row = screen.getByRole("link", { name: title });
      fireEvent.pointerEnter(row, { pointerType: "mouse" });
      fireEvent.mouseEnter(row);
      fireEvent.pointerMove(row, { pointerType: "mouse" });
      fireEvent.mouseMove(row);
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(tooltips(), `with the pointer on ${title}`).toEqual([]);
      fireEvent.mouseLeave(row);
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    }
  });

  test("each row is a link named by its whole title, the current one marked", () => {
    render(<ThreadList threads={THREADS} currentId="a2" />);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("aria-label") ?? l.textContent)).toEqual(THREADS.map((t) => t.title));
    expect(links.map((l) => l.getAttribute("aria-current"))).toEqual([null, "page", null]);
    expect(links.map((l) => l.querySelector(".agent-threads__title")?.textContent)).toEqual(THREADS.map((t) => t.title));
  });
});
