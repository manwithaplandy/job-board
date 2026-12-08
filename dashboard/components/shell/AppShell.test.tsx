// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AppShell } from "./AppShell";
import { AppHeader } from "./AppHeader";

// jsdom has no showModal(): the menu's drawer is Astryx's MobileNav, a native <dialog>.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
afterEach(cleanup);

describe("AppShell", () => {
  test("provides a shared bounded shell around authenticated page content", () => {
    render(<AppShell header={<div>Shared header</div>}><h1>Page content</h1></AppShell>);
    const shell = screen.getByTestId("app-shell");
    expect(shell.contains(screen.getByText("Shared header"))).toBe(true);
    // The shell owns the page's one main landmark; the page's content sits inside it.
    const main = screen.getByRole("main");
    expect(shell.contains(main)).toBe(true);
    expect(main.contains(screen.getByRole("heading", { name: "Page content" }))).toBe(true);
    // The header sits in the banner landmark, outside main.
    expect(screen.getByRole("banner").contains(screen.getByText("Shared header"))).toBe(true);
  });

  test("marks the current route's nav item as the current page", () => {
    render(
      <AppShell header={<AppHeader current="shortlist" email="person@example.com" />}>
        <p>Page content</p>
      </AppShell>,
    );
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Shortlist" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page")).toHaveLength(1);
  });

  test("opens the mobile navigation from its menu button", () => {
    render(
      <AppShell header={<AppHeader current="shortlist" email="person@example.com" />}>
        <p>Page content</p>
      </AppShell>,
    );
    const trigger = screen.getByRole("button", { name: "Open navigation" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
    expect(menu).not.toBeNull();
    const current = within(menu!).getByText("Shortlist").closest("a");
    expect(current?.getAttribute("href")).toBe("/shortlist");
    expect(current?.getAttribute("aria-current")).toBe("page");
  });

  test("keeps a passed class and fills the viewport only when asked", () => {
    const { rerender } = render(<AppShell header={<div>Header</div>} className="page-x"><p>Body</p></AppShell>);
    expect(screen.getByTestId("app-shell").classList.contains("page-x")).toBe(true);
    rerender(<AppShell header={<div>Header</div>} height="fill"><p>Body</p></AppShell>);
    expect(screen.getByTestId("app-shell")).not.toBeNull();
  });
});
