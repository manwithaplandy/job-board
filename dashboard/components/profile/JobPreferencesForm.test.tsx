// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ProfileRow } from "@/lib/types";
import { JobPreferencesForm } from "./JobPreferencesForm";

const mocks = vi.hoisted(() => ({ saveJobPreferences: vi.fn() }));
vi.mock("@/app/actions/profileSettings", () => ({
  saveJobPreferences: mocks.saveJobPreferences,
}));

afterEach(cleanup);

const profile = {
  preferred_locations: ["London"],
  instructions: "Prioritize platform engineering; avoid adtech.",
  company_instructions: "Prefer developer tools companies.",
} as ProfileRow;

describe("JobPreferencesForm", () => {
  test("uses the route heading and renders only persisted preference controls", () => {
    const { container } = render(
      <main>
        <h1>Job Preferences</h1>
        <JobPreferencesForm
          profile={profile}
          locations={[{ location: "London", count: 12 }]}
        />
      </main>,
    );

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    for (const name of [
      "Where you want to work",
      "Companies and industries",
      "Rolefit will",
    ]) {
      expect(screen.getByRole("heading", { name })).not.toBeNull();
    }

    expect(container.querySelector('textarea[name="company_instructions"]')).not.toBeNull();
    expect(container.textContent).toContain(
      "Rolefit will use your locations and written guidance when reviewing jobs.",
    );

    for (const name of [
      "target_role",
      "seniority",
      "work_style",
      "employment_type",
      "salary",
    ]) {
      expect(container.querySelector(`[name="${name}"]`)).toBeNull();
    }
  });

  test("has no instructions field; it points to What I'm looking for instead", () => {
    const { container } = render(
      <JobPreferencesForm profile={profile} locations={[{ location: "London", count: 12 }]} />,
    );
    expect(container.querySelector('[name="instructions"]')).toBeNull();
    expect(screen.queryByRole("heading", { name: "Priorities and deal-breakers" })).toBeNull();
    expect(screen.queryByText(/Current job guidance/)).toBeNull();
    expect(screen.queryByText(/Prioritize platform engineering/)).toBeNull();
    expect(screen.getByText(/now live in What I'm looking for/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit what you're looking for" }).getAttribute("href")).toBe("/looking-for");
  });

  test("maps an empty-location server error to the visible combobox", async () => {
    mocks.saveJobPreferences.mockResolvedValueOnce({
      status: "error",
      message: "Check the highlighted fields.",
      fieldErrors: { preferred_locations: "Pick at least one location." },
    });
    render(
      <JobPreferencesForm
        profile={{ ...profile, preferred_locations: ["London"] }}
        locations={[{ location: "London", count: 12 }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove London" }));
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));

    await screen.findAllByText("Pick at least one location.");
    const combobox = screen.getByRole("combobox");
    const summaryLink = screen.getByRole("link", { name: "Pick at least one location." });
    await waitFor(() => expect(document.activeElement).toBe(combobox));
    expect(summaryLink.getAttribute("href")).toBe(`#${combobox.id}`);
    expect(combobox.getAttribute("aria-invalid")).toBe("true");
    // The field's own message (not the summary link) describes the combobox.
    const described = (combobox.getAttribute("aria-describedby") ?? "").split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(described).toContain("Pick at least one location.");
  });

  test("updates interpretation preview from live values and keeps save/reset baselines synchronized", async () => {
    mocks.saveJobPreferences.mockResolvedValue({ status: "success", savedAt: "2026-07-10T12:00:00Z" });
    render(<JobPreferencesForm profile={profile} locations={[{ location: "London", count: 12 }, { location: "Paris", count: 7 }]} />);
    fireEvent.focus(screen.getByRole("combobox"));
    // The picker's list fills in a tick after focus (Astryx Typeahead).
    const paris = await screen.findByRole("option", { name: /Paris/ });
    fireEvent.mouseDown(paris);
    fireEvent.click(paris);
    expect(await screen.findByText(/London, Paris/)).toBeTruthy();
    const guidance = screen.getByLabelText("Companies and industries", { selector: "textarea" });
    fireEvent.change(guidance, { target: { value: "Prefer climate companies" } });
    expect(screen.getByText(/Current company guidance: Prefer climate companies/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await screen.findByText("Changes saved");
    fireEvent.change(guidance, { target: { value: "Temporary edit" } });
    expect(screen.queryByText("Changes saved")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText(/Current company guidance: Prefer climate companies/)).toBeTruthy();
    expect(screen.getByText(/London, Paris/)).toBeTruthy();
  });
});
