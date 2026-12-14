// @vitest-environment jsdom
import { Button } from "@astryxdesign/core/Button";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { AppShell } from "@/components/shell/AppShell";
import { BackLink, FormActions, PageHeader } from "./Navigation";

afterEach(cleanup);

describe("shared page structure", () => {
  test("the shell owns the banner and the page title and actions belong to main", () => {
    render(
      <AppShell header="Shared header">
        <PageHeader
          eyebrow="Settings"
          title="Profile"
          description="Manage your role fit"
          actions={<Button href="/edit" label="Edit" />}
        />
      </AppShell>,
    );

    const main = within(screen.getByRole("main"));
    expect(main.queryAllByRole("banner")).toHaveLength(0);
    expect(screen.getByRole("banner").textContent).toBe("Shared header");
    expect(main.getByRole("heading", { name: "Profile", level: 1 })).toBeTruthy();
    expect(main.getByText("Settings")).toBeTruthy();
    expect(main.getByText("Manage your role fit")).toBeTruthy();
    expect(main.getByRole("link", { name: "Edit" }).getAttribute("href")).toBe("/edit");
  });

  test.each([
    ["Jobs", "Back to Jobs"],
    ["Back to profile", "Back to profile"],
  ])("the back link gives %s a single direction and keeps its destination", (label, name) => {
    render(<BackLink href="/parent">{label}</BackLink>);
    const link = screen.getByRole("link", { name });
    expect(link.getAttribute("href")).toBe("/parent");
    expect(link.textContent).toBe(label);
  });

  test("names the form action group and preserves each button's type", () => {
    render(
      <FormActions>
        <Button variant="ghost" label="Cancel" />
        <Button variant="primary" type="submit" label="Save" />
      </FormActions>,
    );
    const actions = within(screen.getByRole("group", { name: "Form actions" }));
    expect(actions.getByRole("button", { name: "Cancel" }).getAttribute("type")).toBe("button");
    expect(actions.getByRole("button", { name: "Save" }).getAttribute("type")).toBe("submit");
  });
});
