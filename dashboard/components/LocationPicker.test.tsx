// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { LocationPicker } from "./LocationPicker";

afterEach(cleanup);

const options = [
  { location: "London", count: 12 },
  { location: "New York, NY", count: 8 },
];

// The list fills in after the input is focused or typed into, so every lookup waits for it.
const option = (name: RegExp) => screen.findByRole("option", { name }, { timeout: 2000 });
const announced = () => screen.getAllByRole("status").map((el) => el.textContent).join("|");
function choose(el: HTMLElement) {
  fireEvent.mouseDown(el);
  fireEvent.click(el);
}

describe("LocationPicker", () => {
  test("stays expanded and announces an empty result set", async () => {
    render(<LocationPicker name="preferred_locations" options={options} defaultValue={[]} />);
    const combobox = screen.getByRole("combobox");
    fireEvent.focus(combobox);
    fireEvent.change(combobox, { target: { value: "nowhere" } });

    await waitFor(() => expect(announced()).toContain("No matching locations"));
    expect(combobox.getAttribute("aria-expanded")).toBe("true");
  });

  test("renders each result as the interactive option without a nested button", async () => {
    render(<LocationPicker name="preferred_locations" options={options} defaultValue={[]} />);
    fireEvent.focus(screen.getByRole("combobox"));

    const london = await option(/London/);
    expect(london.querySelector("button")).toBeNull();
    expect(london.textContent).toContain("12");
    choose(london);
    await waitFor(() => expect((screen.getByDisplayValue('["London"]') as HTMLInputElement).name).toBe("preferred_locations"));
  });

  test("lists each chosen location with a named remove control that drops it from the posted value", () => {
    render(<LocationPicker name="preferred_locations" options={options} defaultValue={["London"]} />);
    expect(screen.getByText("London")).toBeTruthy();
    expect((screen.getByDisplayValue('["London"]') as HTMLInputElement).name).toBe("preferred_locations");
    fireEvent.click(screen.getByRole("button", { name: "Remove London" }));
    expect((screen.getByDisplayValue("[]") as HTMLInputElement).name).toBe("preferred_locations");
    expect(screen.queryByText("London")).toBeNull();
  });

  test("after a chip is removed, focus moves to the picker's input, not to the page", async () => {
    render(<LocationPicker name="preferred_locations" options={options} defaultValue={["London", "New York, NY"]} />);
    const remove = screen.getByRole("button", { name: "Remove London" });
    remove.focus();
    expect(document.activeElement).toBe(remove);
    fireEvent.click(remove);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
    expect(screen.queryByRole("button", { name: "Remove London" })).toBeNull();
    // The same from the keyboard: Enter on the button activates it, and focus still has somewhere to go.
    const second = screen.getByRole("button", { name: "Remove New York, NY" });
    second.focus();
    fireEvent.keyDown(second, { key: "Enter" });
    fireEvent.click(second);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
  });

  test("dispatches bubbling input events only after user additions and removals", async () => {
    const onInput = vi.fn();
    const { container } = render(
      <form onInput={onInput}>
        <LocationPicker name="preferred_locations" options={options} defaultValue={["London"]} />
      </form>,
    );
    const hidden = container.querySelector<HTMLInputElement>('input[name="preferred_locations"]')!;
    expect(onInput).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove London" }));
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onInput.mock.calls[0][0].target).toBe(hidden);

    fireEvent.focus(screen.getByRole("combobox"));
    choose(await option(/London/));
    await waitFor(() => expect(onInput).toHaveBeenCalledTimes(2));
    expect(onInput.mock.calls[1][0].target).toBe(hidden);
  });

  test("filters by a case-insensitive substring, hides chosen locations, and clears the query after a choice", async () => {
    render(<LocationPicker name="preferred_locations" options={options} defaultValue={[]} />);
    const combobox = screen.getByRole("combobox", { name: /Locations to include/ }) as HTMLInputElement;
    fireEvent.focus(combobox);
    fireEvent.change(combobox, { target: { value: "york" } });
    choose(await option(/New York/));
    await waitFor(() => expect(screen.getByDisplayValue('["New York, NY"]')).toBeTruthy());
    expect(screen.queryByRole("option", { name: /London/ })).toBeNull();
    await waitFor(() => expect(combobox.value).toBe(""));
    fireEvent.focus(combobox);
    expect(await option(/London/)).toBeTruthy();
    expect(screen.queryByRole("option", { name: /New York/ })).toBeNull();
  });

  test("reports each selection to the caller and marks the field invalid when asked", async () => {
    const onSelectionChange = vi.fn();
    render(<LocationPicker name="preferred_locations" options={options} defaultValue={[]} ariaInvalid onSelectionChange={onSelectionChange} />);
    const combobox = screen.getByRole("combobox");
    expect(combobox.getAttribute("aria-invalid")).toBe("true");
    fireEvent.focus(combobox);
    choose(await option(/London/));
    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledWith(["London"]));
  });

  test("Enter in the open list never submits the surrounding form", async () => {
    render(<form onSubmit={(event) => event.preventDefault()}><LocationPicker name="preferred_locations" options={options} defaultValue={[]} /></form>);
    const combobox = screen.getByRole("combobox");
    fireEvent.focus(combobox);
    await option(/London/);
    expect(fireEvent.keyDown(combobox, { key: "Enter" })).toBe(false);
  });
});
