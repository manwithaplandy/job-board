// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ModelPicker } from "./ModelPicker";

afterEach(cleanup);

const models = [
  { id: "openai/example", name: "Example", pricing: { prompt: "", completion: "" } },
  { id: "anthropic/other", name: "Other", pricing: { prompt: "", completion: "" } },
];

function picker(defaultValue: string | null = null) {
  return <ModelPicker label="Résumé model" name="model_resume" models={models}
    curated={models.map((model) => model.id)} defaultValue={defaultValue} placeholder="Example" />;
}

// The list fills in a tick after the field is focused or typed into, so every lookup waits for it.
const option = (name: RegExp) => screen.findByRole("option", { name }, { timeout: 2000 });
const announced = () => screen.getAllByRole("status").map((el) => el.textContent).join("|");
const hiddenValue = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[name="model_resume"]')!;
function choose(el: HTMLElement) {
  fireEvent.mouseDown(el);
  fireEvent.click(el);
}

describe("ModelPicker", () => {
  test("stays expanded and announces an empty result set", async () => {
    render(picker());
    const combobox = screen.getByRole("combobox");
    fireEvent.focus(combobox);
    fireEvent.change(combobox, { target: { value: "nowhere" } });

    await waitFor(() => expect(announced()).toContain("No matching models"));
    expect(combobox.getAttribute("aria-expanded")).toBe("true");
  });

  test("renders each result as the interactive option without a nested button", async () => {
    const { container } = render(picker());
    fireEvent.focus(screen.getByRole("combobox"));

    const example = await option(/Example/);
    expect(example.querySelector("button")).toBeNull();
    choose(example);
    await waitFor(() => expect(hiddenValue(container).value).toBe("openai/example"));
  });

  test("lists the curated models until you type, then every model that matches", async () => {
    render(<ModelPicker label="Résumé model" name="model_resume" models={models}
      curated={["openai/example"]} defaultValue={null} placeholder="Example" />);
    const combobox = screen.getByRole("combobox");
    fireEvent.focus(combobox);
    await option(/Example/);
    expect(screen.queryByRole("option", { name: /Other/ })).toBeNull();
    fireEvent.change(combobox, { target: { value: "oth" } });
    await option(/Other/);
  });

  test("dispatches a bubbling input event from the hidden field after selection", async () => {
    const onInput = vi.fn();
    const { container } = render(<form onInput={onInput}>{picker()}</form>);
    const hidden = hiddenValue(container);
    expect(onInput).not.toHaveBeenCalled();

    fireEvent.focus(screen.getByRole("combobox"));
    choose(await option(/Example/));
    await waitFor(() => expect(onInput).toHaveBeenCalledTimes(1));
    expect(onInput.mock.calls[0][0].target).toBe(hidden);
  });

  test("clears a saved selection and dispatches one bubbling input event from the hidden field", () => {
    const onInput = vi.fn();
    const { container } = render(<form onInput={onInput}>{picker("openai/example")}</form>);
    const hidden = hiddenValue(container);
    expect(hidden.value).toBe("openai/example");
    expect(onInput).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Clear model (use default)" }));

    expect(hidden.value).toBe("");
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onInput.mock.calls[0][0].target).toBe(hidden);
  });

  test("after the selection is cleared, focus moves to the field, not to the page", async () => {
    render(picker("openai/example"));
    const clear = screen.getByRole("button", { name: "Clear model (use default)" });
    clear.focus();
    fireEvent.click(clear);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
    expect(screen.queryByRole("button", { name: "Clear model (use default)" })).toBeNull();
  });

  test("names the field, shows its hint and the saved model, and offers to clear it", () => {
    render(<ModelPicker label="Résumé model" hint="Used for drafts" name="model_resume" models={models}
      curated={models.map((model) => model.id)} defaultValue="openai/example" placeholder="Example" />);
    expect(screen.getByRole("combobox", { name: "Résumé model" })).toBeTruthy();
    expect(screen.getByText("Used for drafts")).toBeTruthy();
    // The saved model is the field's visible value.
    expect(screen.getByRole("button", { name: /openai\/example/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear model (use default)" })).toBeTruthy();
  });

  test("offers no clear control while nothing is selected", () => {
    render(picker());
    expect(screen.queryByRole("button", { name: "Clear model (use default)" })).toBeNull();
  });

  test("shows the default model when nothing is saved", () => {
    render(picker());
    expect(screen.getByRole("combobox").getAttribute("placeholder")).toBe("Default: Example");
  });

  test("a field error is announced and marks the field invalid", async () => {
    render(<ModelPicker label="Résumé model" name="model_resume" models={models} curated={[]} defaultValue={null}
      placeholder="Example" error="Gemini Flash 3.5 requires the Pro plan." />);
    expect(screen.getByRole("combobox").getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(screen.getAllByRole("alert").some((alert) => /requires the Pro plan/.test(alert.textContent ?? ""))).toBe(true));
  });
});
