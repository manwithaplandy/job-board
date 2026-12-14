// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SectionFormShell } from "./SectionFormShell";
import type { SectionSaveState } from "@/lib/profileSettingsState";

afterEach(cleanup);

test("renders the upgrade CTA link to /billing when the action returns one", async () => {
  const action = async (): Promise<SectionSaveState> => ({
    status: "error",
    message: "Check the highlighted fields.",
    fieldErrors: { model_stage2: "Gemini Flash 3.5 requires the Pro plan." },
    upgrade: { href: "/billing", label: "Upgrade to Pro" },
  });
  render(
    <SectionFormShell action={action} submitLabel="Save">
      <input name="model_stage2" defaultValue="x" />
    </SectionFormShell>,
  );
  // Make the form dirty so the submit button enables, then submit.
  fireEvent.input(screen.getByDisplayValue("x"), { target: { value: "y" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const link = await screen.findByRole("link", { name: "Upgrade to Pro" });
  expect(link.getAttribute("href")).toBe("/billing");
});

const formOf = () => document.querySelector("form")!;

test("pressing Enter in a pristine form does not run the action", () => {
  const action = vi.fn(async (): Promise<SectionSaveState> => ({ status: "success", savedAt: "now" }));
  render(<SectionFormShell action={action} submitLabel="Save"><input name="name" defaultValue="Ada" aria-label="Name" /></SectionFormShell>);
  // Enter in a field asks the form to submit through its default button: the same request.
  act(() => formOf().requestSubmit());
  expect(action).not.toHaveBeenCalled();
});

test("a form that is saving does not submit a second time", async () => {
  let finish!: (state: SectionSaveState) => void;
  const action = vi.fn(() => new Promise<SectionSaveState>((done) => { finish = done; }));
  render(<SectionFormShell action={action} submitLabel="Save"><input name="name" defaultValue="Ada" aria-label="Name" /></SectionFormShell>);
  fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Grace" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saving…");
  expect(action).toHaveBeenCalledTimes(1);
  act(() => formOf().requestSubmit());
  act(() => formOf().requestSubmit());
  expect(action).toHaveBeenCalledTimes(1);
  await act(async () => finish({ status: "success", savedAt: "now" }));
  await waitFor(() => expect(screen.getByText("Changes saved")).toBeTruthy());
});

test("a changed form does submit through the same request", async () => {
  const action = vi.fn(async (): Promise<SectionSaveState> => ({ status: "success", savedAt: "now" }));
  render(<SectionFormShell action={action} submitLabel="Save"><input name="name" defaultValue="Ada" aria-label="Name" /></SectionFormShell>);
  fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Grace" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).getAttribute("aria-disabled")).not.toBe("true"));
  act(() => formOf().requestSubmit());
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
});
