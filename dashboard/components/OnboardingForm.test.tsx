// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { OnboardingForm } from "./OnboardingForm";

afterEach(cleanup);

const locationOptions = [{ location: "London", count: 2 }];

describe("OnboardingForm", () => {
  test("labels every field, with the picker as a named combobox and the upload as a file control", () => {
    render(<OnboardingForm action={async () => null} locationOptions={locationOptions} />);
    expect(screen.getByLabelText(/Résumé text/)).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Locations to include/ })).toBeTruthy();
    expect(screen.getByLabelText(/Instructions \(optional\)/)).toBeTruthy();
    expect(screen.getByText("No file chosen")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Build my board" })).toBeTruthy();
  });

  test("marks no field as required (none was)", () => {
    render(<OnboardingForm action={async () => null} locationOptions={locationOptions} />);
    for (const field of [screen.getByLabelText(/Résumé text/), screen.getByLabelText(/Instructions/)] as HTMLInputElement[]) {
      expect(field.required).toBe(false);
      expect(field.labels?.[0]?.textContent ?? "").not.toMatch(/\*|Required/);
    }
  });

  test("posts exactly resume_text, preferred_locations, instructions and resume_pdf", async () => {
    const action = vi.fn(async (_prev: unknown, _form: FormData) => null);
    render(<OnboardingForm action={action} locationOptions={locationOptions} />);
    fireEvent.change(screen.getByLabelText(/Résumé text/), { target: { value: "Ten years of backend work" } });
    fireEvent.change(screen.getByLabelText(/Instructions \(optional\)/), { target: { value: "avoid pure-frontend roles" } });
    const picker = screen.getByRole("combobox", { name: /Locations to include/ });
    fireEvent.focus(picker);
    const option = await screen.findByRole("option", { name: /London/ }, { timeout: 2000 });
    fireEvent.mouseDown(option);
    fireEvent.click(option);

    const form = screen.getByRole("button", { name: "Build my board" }).closest("form")!;
    expect([...new FormData(form).keys()].sort()).toEqual(["instructions", "preferred_locations", "resume_pdf", "resume_text"]);

    await act(async () => { fireEvent.submit(form); });
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const posted = action.mock.calls[0][1] as FormData;
    expect(posted.get("resume_text")).toBe("Ten years of backend work");
    expect(posted.get("instructions")).toBe("avoid pure-frontend roles");
    expect(posted.get("preferred_locations")).toBe('["London"]');
    expect(posted.get("resume_pdf")).toBeInstanceOf(File);
  });

  test("shows each error from the action in its own wording, on the field or as an alert", async () => {
    const action = vi.fn(async () => ({ errors: { resume: "Add your résumé.", locations: "Pick a location.", form: "Something went wrong." } }));
    render(<OnboardingForm action={action as never} locationOptions={locationOptions} />);
    await act(async () => { fireEvent.submit(screen.getByRole("button", { name: "Build my board" }).closest("form")!); });
    // Every message is announced: it sits in an alert (or the field's live announcement) when it appears.
    const alerts = () => screen.getAllByRole("alert").map((a) => a.textContent).join("|");
    await waitFor(() => expect(alerts()).toContain("Pick a location."));
    await waitFor(() => expect(alerts()).toContain("Something went wrong."));
    await waitFor(() => expect(alerts()).toContain("Add your résumé."));
    // The résumé error is the résumé field's own: invalid, and described by the message.
    const resume = screen.getByLabelText(/Résumé text/);
    expect(resume.getAttribute("aria-invalid")).toBe("true");
    const described = (resume.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "");
    expect(described.join("|")).toContain("Add your résumé.");
  });
});
