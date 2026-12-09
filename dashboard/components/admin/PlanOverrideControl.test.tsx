// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// Thin client shell over the server action: assert rendered state + the values handed
// to the (stubbed) action — never real network or DB. The save is the `action` prop, so
// nothing here can reach a real backend.

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
vi.mock("@/app/actions/adminSettings", () => ({ setPlanOverrideAction: vi.fn() }));

import { PlanOverrideControl } from "./PlanOverrideControl";

const UID = "8f14e45f-ceea-4a7b-9c6d-3d1c2b4a5e6f";
type Result = { ok: true } | { ok: false; error: string };
const stub = () => vi.fn<(input: { userId: string; plan: string; expiresAt: string; note: string }) => Promise<Result>>(async () => ({ ok: true }));

afterEach(() => {
  cleanup();
  nav.refresh.mockClear();
});

// The options live in a popover jsdom never shows, so they are queried as hidden.
function pick(name: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name }));
  fireEvent.click(screen.getByRole("option", { name: option, hidden: true }));
}

describe("PlanOverrideControl", () => {
  test("expiry and note stay hidden until a plan is picked", () => {
    render(<PlanOverrideControl userId={UID} plan="" expiresAt="" note="" action={stub()} />);
    expect(screen.getByRole("combobox", { name: "Plan override" }).textContent).toContain("No override");
    expect(screen.queryByRole("combobox", { name: "Override expiry (optional)" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Override note (optional)" })).toBeNull();
    pick("Plan override", "Pro");
    expect(screen.getByRole("combobox", { name: "Override expiry (optional)" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Override note (optional)" })).toBeTruthy();
  });

  test("Set submits plan/expiry/note and refreshes on success", async () => {
    const action = stub();
    render(<PlanOverrideControl userId={UID} plan="pro" expiresAt="2099-01-02" note="" action={action} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Override note (optional)" }), { target: { value: "beta comp" } });
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(await screen.findByRole("button", { name: "Set" })).toBeTruthy(); // action settled
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith({ userId: UID, plan: "pro", expiresAt: "2099-01-02", note: "beta comp" });
    expect(nav.refresh).toHaveBeenCalled();
  });

  test("switching back to No override submits an empty plan (clear)", async () => {
    const action = stub();
    render(<PlanOverrideControl userId={UID} plan="pro" expiresAt="2099-01-02" note="x" action={action} />);
    pick("Plan override", "No override");
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(await screen.findByRole("button", { name: "Set" })).toBeTruthy();
    expect(action).toHaveBeenCalledWith({ userId: UID, plan: "", expiresAt: "", note: "" });
  });

  test("an action error surfaces as an alert and does not refresh", async () => {
    const action = stub();
    action.mockResolvedValueOnce({ ok: false, error: "Expiry must be in the future." });
    render(<PlanOverrideControl userId={UID} plan="" expiresAt="" note="" action={action} />);
    pick("Plan override", "Standard");
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    const alert = (await screen.findByText("Expiry must be in the future.")).closest("[role=alert]");
    expect(alert).toBeTruthy();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  test("a thrown action also shows an alert, and a double press sends one request", async () => {
    const action = stub();
    action.mockRejectedValueOnce(new Error("boom"));
    render(<PlanOverrideControl userId={UID} plan="standard" expiresAt="" note="" action={action} />);
    const set = screen.getByRole("button", { name: "Set" });
    fireEvent.click(set);
    fireEvent.click(set);
    expect((await screen.findByText(/Couldn.t save the override/)).closest("[role=alert]")).toBeTruthy();
    expect(action).toHaveBeenCalledTimes(1);
  });

  test("with onNotice, a failed save is handed to the table's notice row (a new key each failure), not shown in the cell, and cleared on the next press", async () => {
    const action = stub();
    action.mockResolvedValueOnce({ ok: false, error: "Expiry must be in the future." });
    action.mockResolvedValueOnce({ ok: false, error: "Expiry must be in the future." });
    const onNotice = vi.fn();
    render(<PlanOverrideControl userId={UID} plan="" expiresAt="" note="" action={action} onNotice={onNotice} />);
    pick("Plan override", "Standard");
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(UID, "override", { text: "Expiry must be in the future.", key: 1 }));
    expect(screen.queryByText("Expiry must be in the future.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(UID, "override", { text: "Expiry must be in the future.", key: 2 }));
    expect(onNotice).toHaveBeenCalledWith(UID, "override", null);
  });
});
