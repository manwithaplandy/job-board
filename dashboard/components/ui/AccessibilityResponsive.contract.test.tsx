// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { parse } from "postcss";
import { afterEach, describe, expect, test, vi } from "vitest";
import { InviteSettings } from "@/components/admin/InviteSettings";

vi.mock("@/app/actions/adminSettings", () => ({ saveInviteSettingsAction: vi.fn() }));
afterEach(cleanup);

const read = (path: string) => readFileSync(path, "utf8");

describe("accessibility and responsive acceptance contracts", () => {
  test("announces a save outside the busy button and keeps focus on it", async () => {
    const save = Promise.withResolvers<{ ok: true }>();
    const action = vi.fn(() => save.promise);
    const { container } = render(<InviteSettings initialCompPlan="standard" initialDefaultAllowance={3} action={action} />);
    const button = screen.getByRole("button", { name: "Save settings" });
    // Each Astryx button has its own status. The action-specific announcement lives beside it.
    const announcements = () => [...container.querySelectorAll('[role="status"]')].filter((region) => !region.closest("button"));
    expect(announcements()).toHaveLength(1);
    const [status] = announcements();
    expect(status.textContent).toBe("");

    button.focus();
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Saving…" })).toBe(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button);
    expect(announcements()).toEqual([status]);
    expect(status.textContent).toBe("Saving settings");
    fireEvent.click(button);
    expect(action).toHaveBeenCalledTimes(1);

    await act(async () => { save.resolve({ ok: true }); });
    expect(status.textContent).toBe("Saved.");
    expect(document.activeElement).toBe(button);
  });

  test("the page loads the reset, Astryx, Sunny and the accessibility rules with only the page fill at root", () => {
    const globals = parse(read("app/globals.css"));
    const imports: string[] = [];
    const rules: string[] = [];
    globals.walkAtRules("import", (rule) => { imports.push(rule.params); });
    globals.walkRules((rule) => { rules.push(rule.selector); });
    expect(imports.slice(0, 3)).toEqual([
      '"@astryxdesign/core/reset.css"',
      '"@astryxdesign/core/astryx.css"',
      '"../themes/sunny/built/sunnyTheme.css"',
    ]);
    expect(imports).toContain('"./accessibility.css"');
    expect(rules).toEqual(["body"]);
    expect(read("app/globals.css")).toMatch(/body\s*\{\s*background:\s*var\(--color-background-body\);\s*\}/);
  });

  test("keeps announcements in the accessibility tree while clipping them to a single pixel", () => {
    const css = read("app/accessibility.css");
    const rule = /\.sr-only\s*\{([^}]+)\}/.exec(css)?.[1];
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/width:\s*1px/);
    expect(rule).toMatch(/height:\s*1px/);
    expect(rule).toMatch(/overflow:\s*hidden/);
    expect(rule).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(rule).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });

  test("disables all decorative motion when the user requests reduced motion", () => {
    const css = read("app/accessibility.css");
    const rule = /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*,\s*\*::before,\s*\*::after\s*\{([^}]+)\}/.exec(css)?.[1];
    expect(rule).toMatch(/animation-duration:\s*\.01ms\s*!important/);
    expect(rule).toMatch(/animation-iteration-count:\s*1\s*!important/);
    expect(rule).toMatch(/transition-duration:\s*\.01ms\s*!important/);
    expect(rule).toMatch(/scroll-behavior:\s*auto\s*!important/);
  });

  test("the board's detail states use shared, target-safe actions", () => {
    // tests/theme/board.spec.ts measures every control in the detail pane in both pointer modes.
    const detail = read("components/rolefit/JobDetail.tsx");
    expect(detail).toContain("<ErrorState");
    expect(detail).toMatch(/<Button variant="ghost" label="Retry" onClick=\{onRetryDetail\} \/>/);
    expect(detail).toMatch(/<Button\s+href=\{url\}/);
    expect(detail).not.toMatch(/<button\b/);
  });
});
