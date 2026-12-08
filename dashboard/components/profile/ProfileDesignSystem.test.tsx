// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { SectionSaveState } from "@/lib/profileSettingsState";
import { DangerZone } from "@/components/account/DangerZone";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { AppearanceToggle } from "@/components/theme/AppearanceToggle";
import { Field } from "./Field";
import { SectionFormShell } from "./SectionFormShell";
import { SettingsSectionCard } from "./SettingsSectionCard";

vi.mock("@/app/actions/account", () => ({ deleteMyAccount: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const profileRoot = resolve(process.cwd());
const source = (file: string) => readFileSync(resolve(profileRoot, file), "utf8");

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(cleanup);

describe("profile design-system convergence", () => {
  test("all detail routes compose the shared page header", () => {
    for (const file of [
      "app/profile/account/page.tsx",
      "app/profile/advanced/page.tsx",
      "app/profile/application-details/page.tsx",
      "app/profile/application-personalization/page.tsx",
      "app/profile/job-preferences/page.tsx",
      "app/profile/resume/page.tsx",
    ]) expect(source(file), file).toContain("<PageHeader");
  });

  test("profile settings carry no inline presentation", () => {
    for (const file of [
      "components/profile/AccountSettings.tsx",
      "components/profile/AdvancedAiForm.tsx",
      "components/profile/ApplicationDetailsForm.tsx",
      "components/profile/ApplicationPersonalizationForm.tsx",
      "components/profile/JobPreferencesForm.tsx",
      "components/profile/ProfileHub.tsx",
      "components/profile/ResumeSettingsForm.tsx",
      "components/profile/SettingsSectionCard.tsx",
      "components/account/DangerZone.tsx",
      "components/theme/AppearanceToggle.tsx",
    ]) expect(source(file), file).not.toMatch(/\sstyle=\{/);
  });

  test("the field adapter and the form shell label the control, summarise errors with a link, and name the action group", async () => {
    const action = async (): Promise<SectionSaveState> => ({
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors: { name: "Enter a name." },
    });
    render(
      <SectionFormShell action={action} submitLabel="Save details">
        <section aria-labelledby="identity-heading">
          <h2 id="identity-heading">Identity</h2>
          <Field id="name" name="name" label="Name" description="Shown on applications" defaultValue="" />
        </section>
      </SectionFormShell>,
    );
    const field = screen.getByLabelText(/^Name/);
    expect(screen.getByText("Shown on applications")).not.toBeNull();
    fireEvent.input(field, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Please fix the highlighted fields.")).not.toBeNull();
    expect(within(alert).getByRole("link", { name: "Enter a name." }).getAttribute("href")).toBe(`#${field.id}`);
    expect(screen.getByRole("group", { name: "Form actions" })).not.toBeNull();
  });

  test("overview, appearance, export, and destructive actions render their controls", () => {
    render(
      <>
        <SettingsSectionCard title="Résumé" status="Ready" summary="Current" explanation="Used for matching." href="/profile/resume" actionLabel="Review résumé" />
        <ThemeProvider initialChoice="system"><AppearanceToggle /></ThemeProvider>
        <DangerZone />
      </>,
    );
    const card = screen.getByRole("article");
    expect(within(card).getByRole("heading", { level: 2, name: "Résumé" })).not.toBeNull();
    expect(within(card).getByText("Ready")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Review résumé" }).getAttribute("href")).toBe("/profile/resume");
    // The appearance toggle is Astryx's SegmentedControl (Astryx plan Task 2).
    const theme = screen.getByRole("radiogroup", { name: "Theme" });
    for (const name of ["System", "Light", "Dark"]) expect(within(theme).getByRole("radio", { name })).not.toBeNull();
    expect(screen.getByRole("link", { name: "Export my data" }).getAttribute("href")).toBe("/api/account/export");
    expect(screen.getByRole("textbox", { name: /confirm account deletion/i })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Delete account" }).getAttribute("type")).toBe("submit");
  });
});
