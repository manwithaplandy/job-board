// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SubmitButton } from "./SubmitButton";

afterEach(cleanup);

describe("SubmitButton", () => {
  test("submits its form and, while the action runs, is busy under its pending label", async () => {
    let finish: () => void = () => {};
    let submitted = 0;
    const action = () => {
      submitted += 1;
      return new Promise<void>((resolve) => { finish = resolve; });
    };
    render(<form action={action}><SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton></form>);

    const idle = screen.getByRole("button", { name: "Sign in" });
    expect(idle.getAttribute("type")).toBe("submit");
    expect(idle.getAttribute("aria-busy")).toBeNull();

    await act(async () => { fireEvent.click(idle); });
    expect(submitted).toBe(1);
    // useFormStatus reports pending: Astryx's isLoading (busy, blocked, still focusable).
    const pending = screen.getByRole("button", { name: "Signing in…" });
    expect(pending.getAttribute("aria-busy")).toBe("true");
    expect(pending.getAttribute("aria-disabled")).toBe("true");
    // A second press while the action runs does not submit again.
    await act(async () => { fireEvent.click(pending); });
    expect(submitted).toBe(1);

    await act(async () => { finish(); });
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("aria-busy")).toBeNull();
  });
});
