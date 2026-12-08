// @vitest-environment jsdom
import { type ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Header } from "./Header";
import { readFileSync } from "node:fs";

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

describe("Header — search target geometry", () => {
  test("keeps the native search input at least 44px high inside its themed shell", () => {
    renderHeader({ isNarrow: true });
    expect(screen.getByRole("searchbox", { name: "Search roles" })).not.toBeNull();
    expect(readFileSync("components/shell/shell.css", "utf8")).toMatch(/\.app-header__search input\s*\{[^}]*min-height:\s*var\(--target-size\)/s);
  });
});
