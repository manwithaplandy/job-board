// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PayRangeSlider } from "./PayRangeSlider";

afterEach(cleanup);

function setup(overrides: Partial<ComponentProps<typeof PayRangeSlider>> = {}) {
  const onChange = vi.fn();
  const onToggleUndisclosed = vi.fn();
  render(
    <PayRangeSlider
      min={0}
      max={null}
      includeUndisclosed={false}
      onChange={onChange}
      onToggleUndisclosed={onToggleUndisclosed}
      {...overrides}
    />,
  );
  return { onChange, onToggleUndisclosed };
}

describe("PayRangeSlider", () => {
  test("renders both range handles and the include toggle", () => {
    setup();
    expect(screen.getByLabelText("Minimum pay")).toBeTruthy();
    expect(screen.getByLabelText("Maximum pay")).toBeTruthy();
    expect(screen.getByLabelText("Include jobs without listed pay")).toBeTruthy();
  });

  // The thumbs are Astryx's (div role="slider"); jsdom has no layout to drag in, so they move
  // by keyboard here, $10k a step (a drag is in tests/theme/board.spec.ts).
  const thumb = (name: string) => screen.getByRole("slider", { name });
  const press = (name: string, key: string, times = 1) => {
    for (let i = 0; i < times; i++) fireEvent.keyDown(thumb(name), { key });
  };

  test("the thumbs report the range, step and announced values", () => {
    setup({ min: 80, max: 120 });
    expect(thumb("Minimum pay").getAttribute("aria-valuenow")).toBe("80");
    expect(thumb("Maximum pay").getAttribute("aria-valuenow")).toBe("120");
    expect(thumb("Minimum pay").getAttribute("aria-valuetext")).toBe("$80k");
    expect(thumb("Minimum pay").getAttribute("aria-valuemin")).toBe("0");
    expect(thumb("Maximum pay").getAttribute("aria-valuemax")).toBe("400");
  });

  test("an unbounded range announces no minimum and no maximum", () => {
    setup();
    expect(thumb("Minimum pay").getAttribute("aria-valuetext")).toBe("No minimum");
    expect(thumb("Maximum pay").getAttribute("aria-valuetext")).toBe("No maximum");
  });

  test("moving the min handle emits the new floor, top stays unbounded", () => {
    const { onChange } = setup();
    press("Minimum pay", "ArrowRight");
    expect(onChange).toHaveBeenLastCalledWith(10, null);
  });

  test("moving the max handle below the ceiling emits a numeric ceiling", () => {
    const { onChange } = setup({ min: 80 });
    press("Maximum pay", "ArrowLeft");
    expect(onChange).toHaveBeenLastCalledWith(80, 390);
  });

  test("max handle at the ceiling emits null (the '+' state)", () => {
    const { onChange } = setup({ min: 80, max: 200 });
    press("Maximum pay", "End");
    expect(onChange).toHaveBeenLastCalledWith(80, null);
  });

  test("min handle cannot cross above the max handle", () => {
    const { onChange } = setup({ min: 80, max: 120 });
    press("Minimum pay", "End");
    expect(onChange).toHaveBeenLastCalledWith(120, 120);
  });

  test("typing into the max field and blurring commits it", () => {
    const { onChange } = setup({ min: 80 });
    const field = screen.getByLabelText("Maximum pay, in thousands");
    fireEvent.change(field, { target: { value: "150k" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenLastCalledWith(80, 150);
  });

  test("a full-dollar max value (>= 1000) is read as dollars and rescaled to thousands", () => {
    const { onChange } = setup({ min: 80 });
    const field = screen.getByLabelText("Maximum pay, in thousands");
    fireEvent.change(field, { target: { value: "120000" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenLastCalledWith(80, 120);
  });

  test("a bare-number max value (< 1000) is read as thousands as-is", () => {
    const { onChange } = setup({ min: 80 });
    const field = screen.getByLabelText("Maximum pay, in thousands");
    fireEvent.change(field, { target: { value: "120" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenLastCalledWith(80, 120);
  });

  test("clearing the max field means unbounded (+)", () => {
    const { onChange } = setup({ min: 80, max: 150 });
    const field = screen.getByLabelText("Maximum pay, in thousands");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenLastCalledWith(80, null);
  });

  test("toggling the checkbox reports the new state", () => {
    const { onToggleUndisclosed } = setup();
    fireEvent.click(screen.getByLabelText("Include jobs without listed pay"));
    expect(onToggleUndisclosed).toHaveBeenCalledWith(true);
  });
});
