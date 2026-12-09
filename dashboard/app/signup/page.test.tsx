// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// The page imports the signUp server action (next/headers, supabase) — stub it out.
vi.mock("@/app/actions/signup", () => ({ signUp: async () => {} }));
let query = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => query }));

import SignupPage from "@/app/signup/page";

afterEach(() => {
  cleanup();
  query = new URLSearchParams();
});

describe("SignupPage invite-code prefill", () => {
  test("?code= pre-fills the invite input (still editable + required)", () => {
    query = new URLSearchParams({ code: "RF-AAAA-2222" });
    render(SignupPage());
    const input = screen.getByPlaceholderText("Your invite code") as HTMLInputElement;
    expect(input.value).toBe("RF-AAAA-2222");
    expect(input.required).toBe(true);
    expect(input.readOnly).toBe(false);
  });
  test("no code param → empty input", () => {
    render(SignupPage());
    const input = screen.getByPlaceholderText("Your invite code") as HTMLInputElement;
    expect(input.value).toBe("");
  });
});
