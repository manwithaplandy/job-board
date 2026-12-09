// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SectionLinks } from "./SectionLinks";

afterEach(cleanup);

const items = (onFunnel?: () => void) => [
  { key: "overview", label: "Overview", href: "#overview", current: true },
  { key: "funnel", label: "Funnel", href: "#funnel", onClick: onFunnel },
];

describe("SectionLinks", () => {
  test("a nav landmark of real links, aria-current=page on the current one only, and no tab roles", () => {
    render(<SectionLinks label="Sections" items={items()} />);
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(nav.querySelectorAll("a[href]")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Overview" }).getAttribute("href")).toBe("#overview");
    expect(screen.getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Funnel" }).getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });

  test("a link's own click handler runs", () => {
    const onFunnel = vi.fn();
    render(<SectionLinks label="Sections" items={items(onFunnel)} />);
    fireEvent.click(screen.getByRole("link", { name: "Funnel" }));
    expect(onFunnel).toHaveBeenCalledTimes(1);
  });

  test("a link that takes focus is scrolled fully into its strip", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<SectionLinks label="Sections" items={items()} />);
    screen.getByRole("link", { name: "Funnel" }).focus();
    expect(scrollIntoView).toHaveBeenCalledWith({ inline: "nearest", block: "nearest" });
  });
});
