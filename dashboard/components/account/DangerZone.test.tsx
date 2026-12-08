// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { deleteMyAccount } from "@/app/actions/account";
import { DangerZone } from "./DangerZone";

vi.mock("@/app/actions/account", () => ({
  deleteMyAccount: vi.fn(),
}));

afterEach(cleanup);

describe("DangerZone", () => {
  test("offers the export link, the typed confirmation and the destructive action", () => {
    render(<DangerZone />);

    expect(screen.getByRole("link", { name: /export my data/i }).getAttribute("href")).toBe("/api/account/export");
    expect(screen.getByRole("textbox", { name: /confirm account deletion/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /delete account/i }).getAttribute("type")).toBe("submit");
  });

  test("posts exactly the typed confirmation, under the key the action reads", async () => {
    vi.mocked(deleteMyAccount).mockResolvedValue(null);
    render(<DangerZone />);
    fireEvent.change(screen.getByRole("textbox", { name: /confirm account deletion/i }), { target: { value: "DELETE" } });
    fireEvent.click(screen.getByRole("button", { name: /delete account/i }));
    await waitFor(() => expect(deleteMyAccount).toHaveBeenCalledTimes(1));
    const [, data] = vi.mocked(deleteMyAccount).mock.calls[0];
    expect([...data.keys()]).toEqual(["confirm"]);
    expect(data.get("confirm")).toBe("DELETE");
  });

  test("announces a failed deletion as an alert tied to the field", async () => {
    vi.mocked(deleteMyAccount).mockResolvedValue({ error: "Type DELETE (or your email) to confirm." });
    render(<DangerZone />);
    fireEvent.click(screen.getByRole("button", { name: /delete account/i }));
    await waitFor(() => expect(screen.getAllByRole("alert").some((alert) => /Type DELETE \(or your email\) to confirm\./.test(alert.textContent ?? ""))).toBe(true));
    expect(screen.getByRole("textbox", { name: /confirm account deletion/i }).getAttribute("aria-invalid")).toBe("true");
  });
});
