// @vitest-environment jsdom
import { type ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Header } from "./Header";

afterEach(cleanup);

const base: ComponentProps<typeof Header> = {
  search: "",
  onSearch: vi.fn(),
};

const renderHeader = (over: Partial<ComponentProps<typeof Header>> = {}) =>
  render(<Header {...base} {...over} />);

describe("Header — the public board's way in", () => {
  test("'Sign in' links to /login and 'Sign up' to /signup, with no account menu or primary nav", () => {
    renderHeader();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup");
    // The CTA is real navigation — no button-based CTA, no account menu, no signed-in nav.
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /account/i })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open navigation" })).toBeNull();
  });

  test("the brand links home and is marked as the current page", () => {
    renderHeader();
    const brand = screen.getByRole("link", { name: "Rolefit home" });
    expect(brand.getAttribute("href")).toBe("/");
    expect(brand.getAttribute("aria-current")).toBe("page");
  });
});

describe("Header — narrow collapse", () => {
  test("isNarrow=false → the AI-REVIEWED badge shows", () => {
    renderHeader({ isNarrow: false });
    expect(screen.getByText("AI-REVIEWED")).not.toBeNull();
  });

  test("isNarrow=true → the badge is removed and the way in stays", () => {
    renderHeader({ isNarrow: true });
    expect(screen.queryByText("AI-REVIEWED")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign up" })).not.toBeNull();
  });
});

describe("Header — search", () => {
  // The search box is 44px through the theme (TextInput). tests/theme/board.spec.ts measures
  // it at 390px.
  test("the search is a labelled search box that reports what is typed", () => {
    const onSearch = vi.fn();
    renderHeader({ isNarrow: true, onSearch });
    const box = screen.getByRole("searchbox", { name: "Search roles" });
    fireEvent.change(box, { target: { value: "staff" } });
    expect(onSearch).toHaveBeenCalledWith("staff");
  });
});
