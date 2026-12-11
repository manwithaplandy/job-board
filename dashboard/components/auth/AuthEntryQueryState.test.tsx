// @vitest-environment jsdom
import { useLayoutEffect, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ENTRY_QUERY_ATTRIBUTE } from "@/lib/entryQuery";

let query = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => query }));

import { EntryErrorAlert, QueryPresenceGate, SentQuerySwitch, SignupInviteCodeField } from "./AuthEntryQueryState";

// Task M fix round 1, D9: an entry page opened with a query is hidden by the head script until it is drawn for that
// query (lib/entryQuery.ts). Each component that reads the query lets the page be painted, in a layout effect: a
// passive effect runs after the browser has painted the commit, which would be one more frame of nothing.

const html = () => document.documentElement;
const mark = () => html().setAttribute(ENTRY_QUERY_ATTRIBUTE, "pending");

/** Reads the mark in its own layout effect: effects of one commit run in order, all before the paint, passive ones after. */
function AtLayout({ seen }: { seen: Array<string | null> }) {
  useLayoutEffect(() => {
    seen.push(html().getAttribute(ENTRY_QUERY_ATTRIBUTE));
  }, [seen]);
  return null;
}

afterEach(() => {
  cleanup();
  query = new URLSearchParams();
  html().removeAttribute(ENTRY_QUERY_ATTRIBUTE);
});

const CASES: Array<[string, string, ReactNode, () => void]> = [
  ["the invite code field", "code=RF-AAAA-2222", <SignupInviteCodeField key="c" />, () => expect((screen.getByPlaceholderText("Your invite code") as HTMLInputElement).value).toBe("RF-AAAA-2222")],
  ["the error alert", "error=That+invite+code+is+not+valid.", <EntryErrorAlert key="e" />, () => expect(screen.getByRole("alert").textContent).toContain("That invite code is not valid.")],
  ["the sent switch", "sent=1", <SentQuerySwitch key="s" sentView={<p>Check your email</p>}><p>The form</p></SentQuerySwitch>, () => { expect(screen.getByText("Check your email")).toBeTruthy(); expect(screen.queryByText("The form")).toBeNull(); }],
  ["the presence gate", "deleted=1", <QueryPresenceGate key="d" param="deleted"><p>Deleted</p></QueryPresenceGate>, () => expect(screen.getByText("Deleted")).toBeTruthy()],
];

describe("a component that reads the entry query lets the page be painted once it is drawn", () => {
  test.each(CASES)("%s: the mark is gone by the end of the layout phase of the commit that draws it", (_name, search, element, drawn) => {
    query = new URLSearchParams(search);
    mark();
    const seen: Array<string | null> = [];
    render(
      <>
        {element}
        <AtLayout seen={seen} />
      </>,
    );
    drawn();
    expect(seen, "what a later layout effect of the same commit saw").toEqual([null]);
    expect(html().hasAttribute(ENTRY_QUERY_ATTRIBUTE)).toBe(false);
  });

  test.each(CASES)("%s: with no query it draws its plain state and still takes the mark off", (_name, _search, element) => {
    mark();
    const seen: Array<string | null> = [];
    render(
      <>
        {element}
        <AtLayout seen={seen} />
      </>,
    );
    expect(seen).toEqual([null]);
  });
});
