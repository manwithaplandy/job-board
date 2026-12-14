// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppHeader } from "./AppHeader";

// jsdom has no showModal(): the menu's drawer is Astryx's MobileNav, a native <dialog>.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
afterEach(cleanup);

// The six primary destinations (plan Task 1.23), in order. The agent page is the home
// page (plan Task 3.6). The public board and Companies are not in the primary nav: the
// brand links home, and the memo page links to Companies.
const PRIMARY = [
  ["agent", "Agent", "/"],
  ["shortlist", "Shortlist", "/shortlist"],
  ["applications", "Applications", "/applications"],
  ["looking-for", "Looking for", "/looking-for"],
  ["documents", "Documents", "/documents"],
  ["analytics", "Analytics", "/analytics"],
] as const;

const trigger = () => screen.getByRole("button", { name: "Open navigation" });
/** Opens the collapsed navigation and returns its drawer (a dialog named Navigation). */
function openMenu() {
  fireEvent.click(trigger());
  return screen.getByRole("dialog", { name: "Navigation" });
}
const linkRows = (links: HTMLElement[]) => links.map((link) => [link.textContent, link.getAttribute("href")]);

describe("AppHeader", () => {
  test("exposes the brand and the six workspace links with their hrefs in the header and marks the current route", () => {
    render(<AppHeader current="analytics" email="person@example.com" />);

    // The header is one TopNav named Primary: the brand (to the board), then the six.
    const nav = screen.getByRole("navigation", { name: "Primary" });
    const links = within(nav).getAllByRole("link");
    expect(linkRows(links)).toEqual([["Rolefit", "/"], ...PRIMARY.map(([, label, href]) => [label, href])]);
    expect(within(nav).getByRole("link", { name: "Analytics" }).getAttribute("aria-current")).toBe("page");
    expect(links.filter((link) => link.getAttribute("aria-current") === "page")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Account: person@example.com" })).not.toBeNull();
  });

  test("lists the same six links with their hrefs in the mobile menu", () => {
    render(<AppHeader current="agent" email="person@example.com" />);
    const drawer = openMenu();
    expect(linkRows(within(drawer).getAllByRole("link"))).toEqual(PRIMARY.map(([, label, href]) => [label, href]));
  });

  test.each(PRIMARY)("marks %s current in the header and in the collapsed primary navigation", (current, label) => {
    render(<AppHeader current={current} email="person@example.com" isAdmin />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: label }).getAttribute("aria-current")).toBe("page");
    const drawer = openMenu();
    expect(within(drawer).getByRole("link", { name: label }).getAttribute("aria-current")).toBe("page");
    expect(within(drawer).getAllByRole("link").filter((item) => item.getAttribute("aria-current") === "page")).toHaveLength(1);
  });

  test("the brand links home, marked current on the public board, with no Board or Companies in the primary nav", () => {
    render(<AppHeader current="board" email="person@example.com" />);
    const brand = screen.getByRole("link", { name: "Rolefit home" });
    expect(brand.getAttribute("href")).toBe("/");
    expect(brand.getAttribute("aria-current")).toBe("page");
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).queryByRole("link", { name: "Board" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Companies" })).toBeNull();
    // Only the brand is current on the board.
    expect(within(nav).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page")).toEqual([brand]);
    const drawer = openMenu();
    expect(within(drawer).queryByRole("link", { name: "Board" })).toBeNull();
    expect(within(drawer).queryByRole("link", { name: "Companies" })).toBeNull();
  });

  test("the brand link is not marked current off the board", () => {
    render(<AppHeader current="shortlist" email="person@example.com" />);
    expect(screen.getByRole("link", { name: "Rolefit home" }).getAttribute("aria-current")).toBeNull();
  });

  test.each([
    ["app/page.tsx", "agent"],
    ["app/shortlist/page.tsx", "shortlist"],
    ["app/applications/page.tsx", "applications"],
    ["app/looking-for/page.tsx", "looking-for"],
    ["app/documents/page.tsx", "documents"],
    ["app/analytics/page.tsx", "analytics"],
  ] as const)("%s passes current=%s to its header", (file, current) => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(new RegExp(`<(AppHeader|SlimHeader) current="${current}"`));
  });

  test.each([
    ["profile", "Profile"],
    ["billing", "Billing"],
    ["admin", "Admin"],
  ] as const)("marks %s current in the account menu", (current, label) => {
    render(<AppHeader current={current} email="person@example.com" isAdmin />);
    fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
    expect(screen.getByRole("menuitem", { name: label }).getAttribute("aria-current")).toBe("page");
  });

  test("uses a distinct CSS-switched navigation menu without duplicating links in the account popup", () => {
    render(<AppHeader current="board" email="person@example.com" />);
    expect(screen.getByRole("navigation", { name: "Primary" })).not.toBeNull();

    const drawer = openMenu();
    const primaryDestinations = within(drawer).getAllByRole("link").map((item) => item.textContent);
    expect(primaryDestinations).toEqual(["Agent", "Shortlist", "Applications", "Looking for", "Documents", "Analytics"]);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
    const accountDestinations = screen.getAllByRole("menuitem").map((item) => item.textContent);
    // "Invite" is an account-scoped action (opens the invite modal), not a nav
    // destination, so it lives in the account popup between Billing and Sign out
    // without duplicating any primary-nav link.
    expect(accountDestinations).toEqual(["Profile", "Billing", "Feedback", "Invite", "Sign out"]);
    expect(primaryDestinations.filter((destination) => accountDestinations.includes(destination))).toEqual([]);

    // Below 1280px the six links hide and the menu button shows; above it, the reverse.
    const css = readFileSync("components/shell/shell-layout.css", "utf8");
    expect(css).toMatch(/\.shell-nav-narrow\s*\{[^}]*display:\s*none/s);
    expect(css).toMatch(/@media \(max-width: 1280px\)[\s\S]*\.shell-nav-wide[^}]*display:\s*none/s);
    expect(css).toMatch(/@media \(max-width: 1280px\)[\s\S]*\.shell-nav-narrow[^}]*display:\s*contents/s);
    expect(drawer.closest(".shell-nav-narrow")).not.toBeNull();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link", { name: "Agent" })[0].closest(".shell-nav-wide")).not.toBeNull();
  });

  test.each(["keyboard", "tap"])("the menu button opens a modal drawer and Escape returns focus after a %s open", async (method) => {
    render(<AppHeader current="board" email="person@example.com" />);
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    // A WebKit tap, like fireEvent.click(), does not focus the button first.
    if (method === "keyboard") trigger().focus();
    const drawer = openMenu();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(trigger().getAttribute("aria-controls")).toBe(drawer.id);
    expect(drawer.hasAttribute("open")).toBe(true);
    fireEvent.keyDown(within(drawer).getAllByRole("link")[0], { key: "Escape" });
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    // The drawer slides out before its dialog closes.
    await waitFor(() => expect(drawer.hasAttribute("open")).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  test("choosing a destination in the drawer closes it", () => {
    render(<AppHeader current="board" email="person@example.com" />);
    const drawer = openMenu();
    // jsdom cannot navigate; the click's own effect (closing the drawer) is what is tested.
    const stopNavigation = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("click", stopNavigation);
    try {
      fireEvent.click(within(drawer).getByRole("link", { name: "Shortlist" }));
    } finally {
      document.removeEventListener("click", stopNavigation);
    }
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });

  test("keeps board-specific content in the shared header slots", () => {
    render(
      <AppHeader
        current="board"
        email="person@example.com"
        center={<label>Search roles<input /></label>}
        actions={<button type="button">Board action</button>}
      />,
    );
    expect(screen.getByLabelText("Search roles")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Board action" })).not.toBeNull();
  });
});
