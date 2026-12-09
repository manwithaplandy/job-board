// @vitest-environment jsdom
import { readFileSync } from "node:fs";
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

  test("no navigation landmark sits inside another, with the drawer closed or open", () => {
    render(
      <AppShell header={<AppHeader current="shortlist" email="person@example.com" />}>
        <p>Page content</p>
      </AppShell>,
    );
    const nested = () => [...document.querySelectorAll("nav, [role=navigation]")]
      .filter((nav) => nav.parentElement?.closest("nav, [role=navigation]"));
    expect(nested()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(screen.getByRole("dialog", { name: "Navigation" }).querySelector("nav, [role=navigation]")).not.toBeNull();
    expect(nested()).toEqual([]);
  });

  test("scrolls with the window by default and fills the viewport only when asked", () => {
    const { rerender } = render(<AppShell header={<div>Header</div>} className="page-x"><p>Body</p></AppShell>);
    const shell = () => screen.getByTestId("app-shell");
    expect(shell().classList.contains("page-x")).toBe(true);
    expect(shell().getAttribute("data-height")).toBe("auto");
    rerender(<AppShell header={<div>Header</div>} height="fill"><p>Body</p></AppShell>);
    expect(shell().getAttribute("data-height")).toBe("fill");
  });

  // The agent page fills the viewport only at 900px and up, or while a workspace is open
  // (the old shell's rule). jsdom has no layout, so this covers the rule's two halves: the
  // stylesheet scopes it, and its selector matches the frame only with no workspace open.
  test("the agent page frame drops the fill below 900px unless a workspace is open", () => {
    const css = readFileSync("components/agent/agent-layout.css", "utf8");
    const rule = /@media \(max-width: 899\.98px\)\s*\{\s*(\.agent-page-frame:not\(:has\(\.agent-conversation\[data-workspace-open="true"\]\)\))\s*\{[^}]*height:\s*auto;[^}]*min-height:\s*100dvh/s.exec(css);
    expect(rule).not.toBeNull();
    for (const file of ["app/agent/page.tsx", "components/agent/AgentPageFixture.tsx"]) {
      expect(readFileSync(file, "utf8"), file).toContain('<AppShell height="fill" className="agent-page-frame"');
    }

    const page = (open: boolean) => (
      <AppShell header={<div>Header</div>} height="fill" className="agent-page-frame">
        <div className="agent-conversation" data-workspace-open={open ? "true" : "false"}>Chat</div>
      </AppShell>
    );
    const { rerender } = render(page(false));
    const frame = screen.getByTestId("app-shell");
    expect(frame.getAttribute("data-height")).toBe("fill");
    expect(frame.matches(rule![1])).toBe(true);
    rerender(page(true));
    expect(frame.matches(rule![1])).toBe(false);
  });
});
