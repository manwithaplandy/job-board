// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render as renderRaw, screen } from "@testing-library/react";

// The generator is a thin client shell over the server action: assert on rendered
// state and the values handed to the (mocked) action — never real network or DB
// (dashboard-component-tests-jsdom convention).

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));

type Result = { ok: true; code: string } | { ok: false; error: string };
const action = vi.hoisted(() => ({
  createInviteAction: vi.fn<(input: unknown) => Promise<Result>>(async () => ({ ok: true, code: "RF-QQQQ-WWWW" })),
}));
// The page's real action is never reached: the component is handed the stub as its `action` prop.
vi.mock("@/app/actions/invites", () => ({ createInviteAction: vi.fn() }));

import { InviteGenerator } from "./InviteGenerator";
import { CopyButton } from "./CopyButton";

const render = () => renderRaw(<InviteGenerator action={action.createInviteAction} />);

// An Astryx number field commits what was typed when it loses focus (or on Enter).
const typeNumber = (name: string, text: string) => {
  const input = screen.getByRole("spinbutton", { name });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
};

afterEach(() => {
  cleanup();
  nav.refresh.mockClear();
  action.createInviteAction.mockClear();
});

describe("InviteGenerator", () => {
  test("renders note / max-uses / expires fields and a submit control; custom code starts collapsed", () => {
    render();
    expect(screen.getByRole("textbox", { name: "Note" })).toBeTruthy();
    expect(screen.getByRole("spinbutton", { name: "Max uses" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Expires" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Generate invite" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Custom code" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use a custom code" }));
    expect(screen.getByRole("textbox", { name: "Custom code" })).toBeTruthy();
  });

  test("submits parsed values, shows the minted code, and refreshes the list", async () => {
    render();
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "beta friend" } });
    typeNumber("Max uses", "5");
    fireEvent.click(screen.getByRole("button", { name: "Generate invite" }));
    expect(await screen.findByText("RF-QQQQ-WWWW")).toBeTruthy();
    expect(action.createInviteAction).toHaveBeenCalledWith({
      note: "beta friend",
      maxUses: 5,
      expiresAt: null,
      code: undefined,
    });
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Copy RF-QQQQ-WWWW" })).toBeTruthy();
  });

  test("an empty Max uses is refused, not sent as 1 (the table of every refused value is in numberFields.test.tsx)", async () => {
    render();
    typeNumber("Max uses", "");
    fireEvent.click(screen.getByRole("button", { name: "Generate invite" }));
    expect(await screen.findByText("Enter a whole number from 1 to 1000.")).toBeTruthy();
    expect(action.createInviteAction).not.toHaveBeenCalled();
  });

  test("submits a non-empty expiry date and a trimmed custom code", async () => {
    render();
    fireEvent.click(screen.getByRole("button", { name: "Use a custom code" }));
    const expires = screen.getByRole("combobox", { name: "Expires" });
    fireEvent.change(expires, { target: { value: "2026-12-31" } });
    fireEvent.blur(expires);
    fireEvent.change(screen.getByRole("textbox", { name: "Custom code" }), {
      target: { value: " TEAM-2026 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate invite" }));
    expect(await screen.findByText("RF-QQQQ-WWWW")).toBeTruthy();
    expect(action.createInviteAction).toHaveBeenCalledWith({
      note: undefined,
      maxUses: 1,
      expiresAt: "2026-12-31",
      code: "TEAM-2026",
    });
  });

  test("an impossible expiry blocks an unlimited invite until corrected", async () => {
    render();
    const date = screen.getByRole("combobox", { name: "Expires" });
    const generate = screen.getByRole("button", { name: "Generate invite" });
    fireEvent.input(date, { target: { value: "02/30/2027" } });
    fireEvent.blur(date);
    fireEvent.click(generate);
    expect(action.createInviteAction).not.toHaveBeenCalled();
    expect(date.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(date);

    fireEvent.input(date, { target: { value: "12/31/2027" } });
    fireEvent.blur(date);
    fireEvent.click(generate);
    expect(await screen.findByText("RF-QQQQ-WWWW")).toBeTruthy();
    expect(action.createInviteAction).toHaveBeenCalledWith(expect.objectContaining({ expiresAt: "2027-12-31" }));
  });

  test("a keyboard submit refuses an unfinished expiry instead of using the last date, then allows clearing", async () => {
    render();
    const date = screen.getByRole("combobox", { name: "Expires" });
    const form = date.closest("form")!;
    fireEvent.input(date, { target: { value: "2028-05-01" } });
    fireEvent.blur(date);
    act(() => date.focus());
    fireEvent.input(date, { target: { value: "02/" } });
    fireEvent.keyDown(date, { key: "Enter" });
    fireEvent.submit(form);
    expect(action.createInviteAction).not.toHaveBeenCalled();
    expect(date.getAttribute("aria-invalid")).toBe("true");
    fireEvent.input(date, { target: { value: "" } });
    fireEvent.keyDown(date, { key: "Enter" });
    fireEvent.submit(form);
    expect(await screen.findByText("RF-QQQQ-WWWW")).toBeTruthy();
    expect(action.createInviteAction).toHaveBeenCalledWith(expect.objectContaining({ expiresAt: null }));
  });

  test("submitting while the date still has focus checks the draft and uses the date committed by blur", async () => {
    render();
    const date = screen.getByRole("combobox", { name: "Expires" });
    const form = date.closest("form")!;
    act(() => date.focus());
    fireEvent.input(date, { target: { value: "bad date" } });
    fireEvent.submit(form);
    expect(action.createInviteAction).not.toHaveBeenCalled();
    expect(date.getAttribute("aria-invalid")).toBe("true");
    fireEvent.input(date, { target: { value: "31/12/2027" } });
    fireEvent.submit(form);
    expect(await screen.findByText("RF-QQQQ-WWWW")).toBeTruthy();
    expect(action.createInviteAction).toHaveBeenCalledWith(expect.objectContaining({ expiresAt: "2027-12-31" }));
  });

  test("an { ok: false } result shows the error and mints nothing", async () => {
    action.createInviteAction.mockResolvedValueOnce({
      ok: false,
      error: "That code already exists.",
    });
    render();
    fireEvent.click(screen.getByRole("button", { name: "Generate invite" }));
    expect(await screen.findByText("That code already exists.")).toBeTruthy();
    expect(screen.queryByText(/RF-QQQQ/)).toBeNull();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  test("a thrown action shows an alert, and a double press sends one request", async () => {
    action.createInviteAction.mockRejectedValueOnce(new Error("boom"));
    render();
    const generate = screen.getByRole("button", { name: "Generate invite" });
    fireEvent.click(generate);
    fireEvent.click(generate);
    expect((await screen.findByText(/Couldn.t create the invite/)).closest("[role=alert]")).toBeTruthy();
    expect(action.createInviteAction).toHaveBeenCalledTimes(1);
  });

  // Task M fix round 1, D5: "Use a custom code", and the field that takes its place, are a cell of the generator's
  // own grid, in its first column, so they line up with the fields above them.
  test("Use a custom code and the Custom code field are a cell of the fields' grid", () => {
    render();
    const button = screen.getByRole("button", { name: "Use a custom code" });
    const cell = button.closest(".admin-fields__under");
    expect(cell, "the button's cell").not.toBeNull();
    expect(cell!.parentElement!.className).toContain("admin-fields--generator");
    expect(button.getAttribute("data-variant"), "an outlined button: its box is on the grid's edge, as a field's is").toBe("secondary");
    fireEvent.click(button);
    expect(screen.getByRole("textbox", { name: "Custom code" }).closest(".admin-fields__under")).toBe(cell);
  });

  test("opening the custom code field moves focus into it", () => {
    render();
    fireEvent.click(screen.getByRole("button", { name: "Use a custom code" }));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Custom code" }));
  });
});

describe("CopyButton", () => {
  test("writes its text to the clipboard and flips to 'Copied'", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderRaw(<CopyButton text="RF-QQQQ-WWWW" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy RF-QQQQ-WWWW" }));
    expect(writeText).toHaveBeenCalledWith("RF-QQQQ-WWWW");
    expect(await screen.findByText("Copied")).toBeTruthy();
  });
});
