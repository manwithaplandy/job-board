// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AdminNav } from "./AdminNav";

afterEach(cleanup);

describe("AdminNav", () => {
  test("renders links to every admin console", () => {
    render(<AdminNav active="invites" />);
    expect(screen.getByRole("link", { name: "Tenants" }).getAttribute("href")).toBe(
      "/admin/tenants",
    );
    expect(screen.getByRole("link", { name: "Invites" }).getAttribute("href")).toBe(
      "/admin/invites",
    );
    expect(screen.getByRole("link", { name: "Classification" }).getAttribute("href")).toBe(
      "/admin/classification",
    );
  });

  test("marks the active section as current (and only it)", () => {
    render(<AdminNav active="tenants" />);
    expect(
      screen.getByRole("link", { name: "Tenants" }).getAttribute("aria-current"),
    ).toBe("true");
    expect(
      screen.getByRole("link", { name: "Invites" }).getAttribute("aria-current"),
    ).toBeNull();
  });
});
