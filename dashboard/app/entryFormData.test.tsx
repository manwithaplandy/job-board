// @vitest-environment jsdom
// The sign-in, sign-up, reset and new-password forms, rendered and filled in by label: the
// FormData each one posts has exactly the keys its server action reads, the browser's
// password-manager hooks (type, autocomplete) are in place, and required fields stay required.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const state = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  getClaims: vi.fn(),
  getProfile: vi.fn(),
  saveBoardFilters: vi.fn(),
  signUp: vi.fn(),
  getUserId: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      signInWithPassword: state.signInWithPassword,
      resetPasswordForEmail: state.resetPasswordForEmail,
      updateUser: state.updateUser,
      getClaims: state.getClaims,
    },
  }),
}));
vi.mock("@/lib/queries", () => ({ getProfile: state.getProfile, saveBoardFilters: state.saveBoardFilters }));
vi.mock("@/lib/auth", () => ({ getUserId: state.getUserId }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, delete: () => {} }),
  headers: async () => ({ get: (name: string) => (name === "host" ? "localhost" : null) }),
}));
// The actions end in redirect(): record the call rather than unwinding the form submission.
// The sign-in, sign-up and reset pages are static: their query-string parts read it on the client.
let query = new URLSearchParams();
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useSearchParams: () => query }));
vi.mock("@/app/actions/signup", () => ({ signUp: state.signUp }));

const { default: LoginPage } = await import("@/app/login/page");
const { default: SignupPage } = await import("@/app/signup/page");
const { default: ResetPasswordPage } = await import("@/app/reset-password/page");
const { default: UpdatePasswordPage } = await import("@/app/reset-password/update/page");

beforeEach(() => {
  state.signInWithPassword.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  state.resetPasswordForEmail.mockResolvedValue({});
  state.updateUser.mockResolvedValue({ error: null });
  state.getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } } });
  state.getProfile.mockResolvedValue(null);
  state.signUp.mockResolvedValue(undefined);
  state.getUserId.mockResolvedValue("u1");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  query = new URLSearchParams();
});

const keysOf = (form: HTMLFormElement) => [...new FormData(form).keys()].sort();
const formOf = (button: string) => screen.getByRole("button", { name: button }).closest("form")!;
function fill(label: RegExp, value: string) {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  return input;
}
// A required field shows a visible marker in its label ("*" before, Astryx's "Required" now).
const marked = (input: HTMLElement) => /\*|Required/.test(((input as HTMLInputElement).labels?.[0]?.textContent) ?? "");
async function submit(form: HTMLFormElement) {
  await act(async () => { fireEvent.submit(form); });
}

describe("sign in form", () => {
  it("posts exactly email and password, with the password manager's hooks", async () => {
    render(LoginPage());
    const email = fill(/^Email/, "me@example.com");
    const password = fill(/^Password/, "correct horse");
    expect(email.type).toBe("email");
    expect(email.getAttribute("autocomplete")).toBe("email");
    expect(email.required).toBe(true);
    expect(password.type).toBe("password");
    expect(password.getAttribute("autocomplete")).toBe("current-password");
    expect(password.required).toBe(true);
    expect([marked(email), marked(password)]).toEqual([true, true]);

    const form = formOf("Sign in");
    expect(keysOf(form)).toEqual(["email", "password"]);
    expect(Object.fromEntries(new FormData(form))).toEqual({ email: "me@example.com", password: "correct horse" });

    await submit(form);
    await waitFor(() => expect(state.signInWithPassword).toHaveBeenCalledWith({ email: "me@example.com", password: "correct horse" }));
  });
});

describe("sign up form", () => {
  it("posts exactly email, password and invite_code; the invite code is required and pre-filled from ?code=", async () => {
    query = new URLSearchParams({ code: "RF-AAAA-2222" });
    render(SignupPage());
    const email = fill(/^Email/, "new@example.com");
    const password = fill(/^Password/, "longenough1");
    const code = screen.getByLabelText(/^Invite code/) as HTMLInputElement;
    expect(code.value).toBe("RF-AAAA-2222");
    expect(code.required).toBe(true);
    expect(email.type).toBe("email");
    expect(email.getAttribute("autocomplete")).toBe("email");
    expect(password.type).toBe("password");
    expect(password.getAttribute("autocomplete")).toBe("new-password");
    expect(password.required).toBe(true);
    expect(password.minLength).toBe(8);
    expect([marked(email), marked(password), marked(code)]).toEqual([true, true, true]);

    const form = formOf("Create account");
    expect(keysOf(form)).toEqual(["email", "invite_code", "password"]);

    await submit(form);
    await waitFor(() => expect(state.signUp).toHaveBeenCalledTimes(1));
    const posted = state.signUp.mock.calls[0][0] as FormData;
    expect(Object.fromEntries(posted)).toEqual({ email: "new@example.com", password: "longenough1", invite_code: "RF-AAAA-2222" });
  });
});

describe("reset password form", () => {
  it("posts exactly email", async () => {
    render(ResetPasswordPage());
    const email = fill(/^Email/, "me@example.com");
    expect(email.type).toBe("email");
    expect(email.getAttribute("autocomplete")).toBe("email");
    expect(email.required).toBe(true);
    expect(marked(email)).toBe(true);

    const form = formOf("Send reset link");
    expect(keysOf(form)).toEqual(["email"]);

    await submit(form);
    await waitFor(() => expect(state.resetPasswordForEmail).toHaveBeenCalledWith("me@example.com", expect.anything()));
  });
});

describe("set a new password form", () => {
  it("posts exactly password, as a new-password field of at least 8 characters", async () => {
    render(await UpdatePasswordPage({ searchParams: Promise.resolve({}) }));
    const password = fill(/^New password/, "brand new pass");
    expect(password.type).toBe("password");
    expect(password.getAttribute("autocomplete")).toBe("new-password");
    expect(password.required).toBe(true);
    expect(password.minLength).toBe(8);
    expect(marked(password)).toBe(true);

    const form = formOf("Update password");
    expect(keysOf(form)).toEqual(["password"]);

    await submit(form);
    await waitFor(() => expect(state.updateUser).toHaveBeenCalledWith({ password: "brand new pass" }));
  });
});
