// @vitest-environment jsdom
import { type ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccountMenu } from "./AccountMenu";
import { stubNativeDialog } from "./nativeDialogStub";

// The Invite row opens the invite dialog, an Astryx Dialog (a native <dialog>).
stubNativeDialog();

// AccountMenu now transitively imports the "use server" actions module (via InviteModal),
// which pulls in next/headers. Stub it so the jsdom render doesn't touch server internals.
vi.mock("@/app/actions/userInvites", () => ({
  getInviteStatusAction: vi.fn(async () => ({ ok: true, remaining: 3, granted: 3, emailConfigured: true })),
  sendInvitesAction: vi.fn(),
  generateInviteCodeAction: vi.fn(),
}));

afterEach(cleanup);

const renderMenu = (over: Partial<ComponentProps<typeof AccountMenu>> = {}) =>
  render(<AccountMenu email="a@b.com" {...over} />);

const trigger = () => screen.getByRole("button", { name: /account/i });
const openWithClick = () => fireEvent.click(trigger());
// Astryx keeps a closing menu mounted while it animates out; aria-expanded is the state.
const expectClosed = () => waitFor(() => expect(trigger().getAttribute("aria-expanded")).toBe("false"));
/** Opens from the keyboard: the trigger focused, then an arrow key. Astryx moves focus a tick later. */
async function openWithKey(key: "ArrowDown" | "ArrowUp") {
  trigger().focus();
  fireEvent.keyDown(trigger(), { key });
  await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitem"));
}

describe("AccountMenu — trigger", () => {
  test("is a closed menu-button showing the email initial with the email as accessible name", () => {
    renderMenu();
    const t = trigger();
    expect(t.getAttribute("aria-haspopup")).toBe("menu");
    expect(t.getAttribute("aria-expanded")).toBe("false");
    expect(t.getAttribute("aria-label")).toBe("Account: a@b.com");
    expect(t.textContent).toBe("A");
    // Popup is not rendered while closed.
    expect(screen.queryByRole("menu")).toBeNull();
  });

  test("email=null: accessible name 'Account', bullet initial, no email row when open", () => {
    renderMenu({ email: null });
    const t = trigger();
    expect(t.getAttribute("aria-label")).toBe("Account");
    expect(t.textContent).toBe("•"); // •
    openWithClick();
    expect(screen.getByRole("menu")).not.toBeNull();
    // The email presentation row is absent, so no address text is shown.
    expect(screen.queryByText("a@b.com")).toBeNull();
  });
});

describe("AccountMenu — open contents", () => {
  test("clicking opens the menu with the email row and Profile/Billing items", () => {
    renderMenu();
    openWithClick();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menu")).not.toBeNull();
    expect(screen.getByText("a@b.com")).not.toBeNull();

    const profile = screen.getByRole("menuitem", { name: "Profile" });
    expect(profile.getAttribute("href")).toBe("/profile");
    const billing = screen.getByRole("menuitem", { name: "Billing" });
    expect(billing.getAttribute("href")).toBe("/billing");
  });

  test("Sign out submits a same-origin form POST to /auth/signout", () => {
    // Pins the CSRF-guard contract: it MUST stay a native form submission, not a
    // link/fetch. The Astryx row submits the form with requestSubmit().
    const submitted: HTMLFormElement[] = [];
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(function (this: HTMLFormElement) {
      submitted.push(this);
    });
    try {
      renderMenu();
      openWithClick();
      fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
      expect(submitted).toHaveLength(1);
      expect(submitted[0].getAttribute("method")).toBe("post");
      expect(submitted[0].getAttribute("action")).toBe("/auth/signout");
    } finally {
      requestSubmit.mockRestore();
    }
  });

  test("lists Profile, Billing, Feedback, Invite, Admin (admins only), then Sign out", () => {
    renderMenu({ isAdmin: true });
    openWithClick();
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Profile", "Billing", "Feedback", "Invite", "Admin", "Sign out"]);
    cleanup();
    renderMenu();
    openWithClick();
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Profile", "Billing", "Feedback", "Invite", "Sign out"]);
    expect(screen.getByRole("menuitem", { name: "Feedback" }).getAttribute("href")).toBe("/feedback");
  });

  test("current='billing' marks the Billing item aria-current=page", () => {
    renderMenu({ current: "billing" });
    openWithClick();
    expect(screen.getByRole("menuitem", { name: "Billing" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("menuitem", { name: "Profile" }).getAttribute("aria-current")).toBeNull();
  });

  test("current='admin' marks the Admin item aria-current=page", () => {
    renderMenu({ isAdmin: true, current: "admin" });
    openWithClick();
    expect(screen.getByRole("menuitem", { name: "Admin" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("menuitem", { name: "Profile" }).getAttribute("aria-current")).toBeNull();
  });

  test("Analytics/Companies are absent by default", () => {
    renderMenu();
    openWithClick();
    expect(screen.queryByRole("menuitem", { name: "Analytics" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Companies" })).toBeNull();
  });

  test("Admin link is absent by default (non-admins)", () => {
    renderMenu();
    openWithClick();
    expect(screen.queryByRole("menuitem", { name: "Admin" })).toBeNull();
  });

  test("isAdmin reveals an Admin link to /admin/tenants, with Sign out still last", () => {
    renderMenu({ isAdmin: true });
    openWithClick();
    const admin = screen.getByRole("menuitem", { name: "Admin" });
    expect(admin.getAttribute("href")).toBe("/admin/tenants");
    // Admin joins the nav group; Sign out stays the last item so the keyboard-wrap
    // contract (ArrowDown at end → first) is unchanged.
    const items = screen.getAllByRole("menuitem");
    expect((items[items.length - 1] as HTMLElement).textContent).toBe("Sign out");
  });

  test("stays account-specific rather than duplicating primary navigation", () => {
    renderMenu();
    openWithClick();
    expect(screen.queryByRole("menuitem", { name: "Board" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Analytics" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Companies" })).toBeNull();
    expect(screen.getAllByRole("menuitem")[0]).toBe(screen.getByRole("menuitem", { name: "Profile" }));
  });
});

describe("AccountMenu — keyboard + dismissal", () => {
  test("ArrowDown on the closed trigger opens and focuses the first menuitem", async () => {
    renderMenu();
    await openWithKey("ArrowDown");
    expect(screen.getByRole("menu")).not.toBeNull();
    const items = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(items[0]);
    expect((items[0] as HTMLElement).textContent).toBe("Profile");
  });

  test("ArrowDown at the last item wraps to the first", async () => {
    renderMenu();
    // ArrowUp opens and lands on the last item (Sign out).
    await openWithKey("ArrowUp");
    const items = screen.getAllByRole("menuitem");
    const last = items[items.length - 1];
    expect(document.activeElement).toBe(last);
    expect((last as HTMLElement).textContent).toBe("Sign out");
    // ArrowDown from the last item wraps to the first.
    fireEvent.keyDown(last, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
  });

  test("Escape closes the menu and returns focus to the trigger", async () => {
    renderMenu();
    await openWithKey("ArrowDown");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await expectClosed();
    expect(document.activeElement).toBe(trigger());
  });

  test("a press outside the menu closes it (the browser's popover light dismiss)", () => {
    renderMenu();
    openWithClick();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    // Astryx closes a mouse-opened menu on an outside press through the native
    // popover="auto" light dismiss, which jsdom does not run; the press itself is
    // exercised in a real browser by tests/theme/theme-contract.spec.ts (the proof
    // page's account-style menu). Here: the menu lives in a light-dismiss layer.
    expect(screen.getByRole("menu").closest("[popover]")?.getAttribute("popover")).toBe("auto");
  });
});

describe("AccountMenu — Invite item", () => {
  test("renders an Invite menuitem between Billing and Admin; selecting it closes the menu and opens the modal", async () => {
    renderMenu({ isAdmin: true });
    openWithClick();
    const items = screen.getAllByRole("menuitem").map((el) => el.textContent);
    expect(items.indexOf("Invite")).toBeGreaterThan(items.indexOf("Billing"));
    expect(items.indexOf("Invite")).toBeLessThan(items.indexOf("Admin"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Invite" }));
    await expectClosed(); // menu closed
    expect(screen.getByRole("dialog")).not.toBeNull(); // modal open
  });
});
