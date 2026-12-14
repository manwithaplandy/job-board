// @vitest-environment jsdom
// The billing buttons post to the Stripe routes and follow the URL the route returns.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ManageBillingButton, SubscribeButton } from "./BillingActions";

const assign = vi.fn();
beforeEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: { set href(value: string) { assign(value); } } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  assign.mockReset();
});

const respond = (body: unknown, status = 200) => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe("SubscribeButton", () => {
  test.each([["standard", "Subscribe to Standard"], ["pro", "Subscribe to Pro"]] as const)("%s posts the plan to the checkout route and follows its URL", async (plan, name) => {
    const fetched = respond({ url: "https://checkout.stripe.test/session" });
    render(<SubscribeButton plan={plan} current={false} />);
    fireEvent.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/session"));
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe("/api/stripe/checkout");
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(String(init!.body))).toEqual({ plan });
  });

  test("the current plan's button is disabled and reads 'Current plan'", () => {
    render(<SubscribeButton plan="pro" current />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Current plan" }).getAttribute("aria-disabled") === "true" || screen.getByRole<HTMLButtonElement>("button", { name: "Current plan" }).disabled).toBe(true);
  });

  test("a failed checkout announces the route's message as an alert and re-enables the button", async () => {
    respond({ error: "Checkout is unavailable." }, 500);
    render(<SubscribeButton plan="pro" current={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe to Pro" }));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((alert) => alert.textContent === "Checkout is unavailable.")).toBe(true);
    expect(assign).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Subscribe to Pro" })).toBeTruthy());
  });
});

describe("ManageBillingButton", () => {
  test("posts to the portal route with no body and follows its URL", async () => {
    const fetched = respond({ url: "https://portal.stripe.test/session" });
    render(<ManageBillingButton />);
    fireEvent.click(screen.getByRole("button", { name: "Manage billing" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://portal.stripe.test/session"));
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe("/api/stripe/portal");
    expect(init).toMatchObject({ method: "POST" });
    expect(init!.body).toBeUndefined();
  });

  test("a failed portal request announces the default message as an alert", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not json", { status: 502 }));
    render(<ManageBillingButton />);
    fireEvent.click(screen.getByRole("button", { name: "Manage billing" }));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((alert) => alert.textContent === "Something went wrong. Please try again.")).toBe(true);
  });
});
