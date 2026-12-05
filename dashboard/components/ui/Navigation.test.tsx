// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Badge, Card } from "./Panel";
import { BackLink, FormActions, MARKED_TEXT, PageHeader, SegmentedControl, TabList, type TabListItem, Tabs } from "./Navigation";

afterEach(cleanup);

describe("layout and navigation primitives", () => {
  test("provides semantic cards, badges, tabs, segments, headers, and actions", () => {
    render(
      <>
        <PageHeader title="Profile" description="Manage your role fit" actions={<a href="/edit">Edit</a>} />
        <BackLink href="/jobs">Jobs</BackLink>
        <Card as="article"><Badge tone="success">Ready</Badge></Card>
        <Tabs label="Profile sections" items={[{ label: "Account", href: "/account", active: true }]} />
        <SegmentedControl label="View" items={[{ label: "List", value: "list" }, { label: "Grid", value: "grid" }]} value="list" onChange={() => {}} />
        <FormActions><button>Save</button></FormActions>
      </>,
    );
    expect(screen.getByRole("heading", { name: "Profile", level: 1 })).not.toBeNull();
    expect(screen.getByRole("link", { name: "Back to Jobs" })).not.toBeNull();
    expect(screen.getByRole("article")).not.toBeNull();
    expect(screen.getByText("Ready").className).toContain("rf-badge--success");
    expect(screen.getByRole("navigation", { name: "Profile sections" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "Account" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("radiogroup", { name: "View" })).not.toBeNull();
    expect(screen.getByRole("radio", { name: "List" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("group", { name: "Form actions" })).not.toBeNull();
  });

  test("renders disabled tabs as non-actionable, non-focusable content", () => {
    render(<Tabs label="Sections" items={[{ label: "Ready", href: "/ready" }, { label: "Unavailable", href: "/unavailable", disabled: true }]} />);
    expect(screen.getByRole("link", { name: "Ready" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: "Unavailable" })).toBeNull();
    const disabled = screen.getByText("Unavailable");
    expect(disabled.tagName).toBe("SPAN");
    expect(disabled.getAttribute("aria-disabled")).toBe("true");
    expect(disabled.getAttribute("tabindex")).toBeNull();
  });

  test("implements roving radio focus, selection, wrapping, and disabled-item skipping", () => {
    const onChange = vi.fn();
    render(<SegmentedControl label="View" items={[{ label: "List", value: "list" }, { label: "Board", value: "board", disabled: true }, { label: "Grid", value: "grid" }]} value="list" onChange={onChange} />);
    const list = screen.getByRole("radio", { name: "List" });
    const board = screen.getByRole("radio", { name: "Board" });
    const grid = screen.getByRole("radio", { name: "Grid" });
    expect(list.getAttribute("tabindex")).toBe("0");
    expect(grid.getAttribute("tabindex")).toBe("-1");
    list.focus();
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(document.activeElement).toBe(grid);
    expect(onChange).toHaveBeenLastCalledWith("grid");
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    expect(document.activeElement).toBe(list);
    fireEvent.keyDown(list, { key: "End" });
    expect(document.activeElement).toBe(grid);
    fireEvent.keyDown(grid, { key: "Home" });
    expect(document.activeElement).toBe(list);
    expect(board.getAttribute("tabindex")).toBe("-1");
  });

  test("defines shared tokens, focus treatment, and 44px interactive targets", () => {
    const globals = readFileSync("app/globals.css", "utf8");
    const css = readFileSync("components/ui/ui.css", "utf8");
    for (const token of ["--font-size-body", "--space-4", "--radius-control", "--control-height", "--control-height-compact", "--content-form", "--content-standard", "--content-workspace", "--elevation-card", "--motion-fast"]) {
      expect(globals).toContain(token);
    }
    expect(css).toMatch(/\.rf-button\s*\{[^}]*min-height:\s*var\(--target-size\)/s);
    expect(css).toMatch(/\.rf-icon-button\s*\{[^}]*min-width:\s*var\(--target-size\)[^}]*min-height:\s*var\(--target-size\)/s);
    expect(css).toMatch(/\.rf-control\s*\{[^}]*min-height:\s*var\(--control-height\)/s);
    expect(css).toMatch(/\.rf-focusable:focus-visible/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(css).toMatch(/prefers-reduced-motion:[\s\S]*\.rf-button__spinner\s*\{[^}]*animation:\s*none/s);
  });

  describe("TabList", () => {
    const items: TabListItem[] = [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }, { id: "c", label: "Gamma" }];
    const panelId = (id: string) => `panel-${id}`;
    const setup = (list = items, value = "a") => {
      const onChange = vi.fn();
      render(<TabList label="Views" items={list} value={value} onChange={onChange} panelId={panelId} />);
      return onChange;
    };

    test("renders a tablist with selectable tabs wired to their panels", () => {
      setup();
      expect(screen.getByRole("tablist", { name: "Views" }).className).toContain("rf-tablist");
      const tabs = screen.getAllByRole("tab");
      expect(tabs.map((tab) => tab.id)).toEqual(["tab-a", "tab-b", "tab-c"]);
      expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
      expect(tabs[1].getAttribute("aria-controls")).toBe("panel-b");
      expect(tabs[0].className).toContain("rf-tablist__tab");
    });

    test("gives only the selected tab a tab stop", () => {
      setup(items, "b");
      expect(screen.getAllByRole("tab").map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
    });

    test("ArrowRight from the last tab wraps to the first and reports it", () => {
      const onChange = setup(items, "c");
      const [first, , last] = screen.getAllByRole("tab");
      last.focus();
      fireEvent.keyDown(last, { key: "ArrowRight" });
      expect(document.activeElement).toBe(first);
      expect(onChange).toHaveBeenLastCalledWith("a");
    });

    test("ArrowLeft from the first tab wraps to the last", () => {
      const onChange = setup();
      const [first, , last] = screen.getAllByRole("tab");
      fireEvent.keyDown(first, { key: "ArrowLeft" });
      expect(document.activeElement).toBe(last);
      expect(onChange).toHaveBeenLastCalledWith("c");
    });

    test("Home and End jump to the ends", () => {
      const onChange = setup(items, "b");
      const [first, middle, last] = screen.getAllByRole("tab");
      fireEvent.keyDown(middle, { key: "End" });
      expect(document.activeElement).toBe(last);
      expect(onChange).toHaveBeenLastCalledWith("c");
      fireEvent.keyDown(last, { key: "Home" });
      expect(document.activeElement).toBe(first);
      expect(onChange).toHaveBeenLastCalledWith("a");
    });

    test("click selects a tab", () => {
      const onChange = setup();
      fireEvent.click(screen.getByRole("tab", { name: "Gamma" }));
      expect(onChange).toHaveBeenCalledWith("c");
    });

    test("a marked tab carries a decorative dot and screen reader text", () => {
      setup([{ id: "a", label: "Alpha", marked: true }, { id: "b", label: "Beta" }]);
      const tab = screen.getByRole("tab", { name: /Alpha/ });
      expect(tab.textContent).toContain(MARKED_TEXT);
      const dot = tab.querySelector(".rf-tablist__dot");
      expect(dot?.getAttribute("aria-hidden")).toBe("true");
      expect(screen.getByRole("tab", { name: "Beta" }).textContent).not.toContain(MARKED_TEXT);
    });

    test("a pending tab is marked, skipped by arrows and not selectable", () => {
      const onChange = setup([{ id: "a", label: "Alpha" }, { id: "b", label: "Beta", pending: true }, { id: "c", label: "Gamma" }]);
      const [first, pending, last] = screen.getAllByRole("tab");
      expect(pending.getAttribute("data-pending")).toBe("true");
      expect(pending.getAttribute("aria-disabled")).toBe("true");
      fireEvent.keyDown(first, { key: "ArrowRight" });
      expect(document.activeElement).toBe(last);
      expect(onChange).toHaveBeenLastCalledWith("c");
      onChange.mockClear();
      fireEvent.click(pending);
      expect(onChange).not.toHaveBeenCalled();
    });

    test("scrolls sideways when it overflows", () => {
      const css = readFileSync("components/ui/ui.css", "utf8");
      expect(css).toMatch(/\.rf-tablist\s*\{[^}]*overflow-x:\s*auto[^}]*overscroll-behavior-x:\s*contain/s);
      expect(css).toMatch(/\.rf-tablist__tab\s*\{[^}]*min-height:\s*var\(--target-size\)/s);
    });
  });

  test("SegmentedControl renders the marked dot and text", () => {
    render(<SegmentedControl label="View" items={[{ label: "List", value: "list", marked: true }, { label: "Grid", value: "grid" }]} value="grid" onChange={() => {}} />);
    const list = screen.getByRole("radio", { name: /List/ });
    expect(list.textContent).toContain(MARKED_TEXT);
    expect(list.querySelector(".rf-tablist__dot")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("radio", { name: "Grid" }).textContent).not.toContain(MARKED_TEXT);
  });
});
