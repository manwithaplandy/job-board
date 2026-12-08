// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ProfileSectionNav } from "./ProfileSectionNav";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/profile/resume",
  useRouter: () => ({ push }),
}));

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  push.mockReset();
});

describe("ProfileSectionNav", () => {
  test("has desktop links and exactly one compact mobile section selector", () => {
    render(<ProfileSectionNav />);
    const nav = screen.getByRole("navigation", { name: "Profile settings" });
    expect(within(nav).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/profile", "/profile/job-preferences", "/profile/resume", "/profile/application-details",
      "/profile/application-personalization", "/profile/advanced", "/profile/account",
    ]);
    for (const name of ["Profile", "Job preferences", "Application details", "Application personalization", "Advanced", "Account"]) {
      expect(within(nav).getByRole("link", { name }).getAttribute("aria-current")).toBeNull();
    }
    // Astryx's link tabs mark the current one with aria-current="true" (the current item
    // in the set), on purpose; the old links said "page".
    expect(within(nav).getByRole("link", { name: "Résumé & experience" }).getAttribute("aria-current")).toBe("true");
    const selectors = screen.getAllByRole("combobox", { name: "Profile section" });
    expect(selectors).toHaveLength(1);
    // The selector shows the current section.
    expect(selectors[0].textContent).toContain("Résumé & experience");
  });

  test("navigates when the mobile section changes", () => {
    render(<ProfileSectionNav />);
    act(() => fireEvent.click(screen.getByRole("combobox", { name: "Profile section" })));
    // The option list is a popover layer, which jsdom never shows, so it counts as hidden.
    act(() => fireEvent.click(screen.getByRole("option", { name: "Account", hidden: true })));
    expect(push).toHaveBeenCalledWith("/profile/account");
  });

  test("shows the links above 760px and the selector below it", () => {
    render(<ProfileSectionNav />);
    const css = readFileSync("components/shell/shell-layout.css", "utf8");
    expect(css).toMatch(/\.shell-section-select\s*\{[^}]*display:\s*none/s);
    expect(css).toMatch(/@media \(max-width: 760px\)[\s\S]*\.shell-section-links\s*\{[^}]*display:\s*none/s);
    expect(css).toMatch(/@media \(max-width: 760px\)[\s\S]*\.shell-section-select\s*\{[^}]*display:\s*block/s);
    expect(screen.getByRole("navigation", { name: "Profile settings" }).closest(".shell-section-links")).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Profile section" }).closest(".shell-section-select")).not.toBeNull();
  });
});
