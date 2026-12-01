// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { render } from "@testing-library/react";
import { Icon, type IconName } from "./Icon";

const NEW_ICONS: readonly IconName[] = [
  "sliders",
  "sparkles",
  "git-branch",
  "layers",
  "check-circle",
  "alert-triangle",
  "panel-right",
];

describe("Icon", () => {
  test.each(NEW_ICONS)("renders %s as an accessible hidden decorative SVG", (name) => {
    const { container } = render(<Icon name={name} size={16} />);
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 20 20");
    expect(svg?.children.length).toBeGreaterThan(0);
  });
});
