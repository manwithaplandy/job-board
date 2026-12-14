// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ENTITLEMENTS, PLAN_PRICE_USD } from "@/lib/entitlements";
import type { SubscriptionRow } from "@/lib/subscriptions";
import { BillingOverview } from "./BillingOverview";

afterEach(cleanup);

const tierConfig = { entitlements: ENTITLEMENTS, prices: PLAN_PRICE_USD };
const subscription = (over: Partial<SubscriptionRow> = {}): SubscriptionRow => ({
  user_id: "u1", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1", plan: "pro", status: "active",
  current_period_end: new Date("2026-08-01T00:00:00Z"), cancel_at_period_end: false, ...over,
});

describe("BillingOverview", () => {
  test("a paying subscriber sees their plan, its status and renewal, the portal button and both plans", () => {
    render(<BillingOverview plan="pro" sub={subscription()} tierConfig={tierConfig} />);
    expect(screen.getByRole("heading", { level: 1, name: "Billing" })).toBeTruthy();
    expect(screen.getByText(/Status:/).textContent).toMatch(/active\s+·\s+renews/);
    expect(screen.getByRole("button", { name: "Manage billing" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Standard" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Pro" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Subscribe to Standard" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Current plan" })).toBeTruthy();
  });

  test("a subscription set to end says so, and a lapsed status is a warning, not 'active'", () => {
    render(<BillingOverview plan="standard" sub={subscription({ plan: "standard", status: "past_due", cancel_at_period_end: true })} tierConfig={tierConfig} />);
    const status = screen.getByText(/Status:/);
    expect(status.textContent).toMatch(/past_due\s+·\s+ends/);
  });

  test("a comped beta invite has a plan but no subscription: it is labelled and has no portal button", () => {
    render(<BillingOverview plan="pro" sub={null} tierConfig={tierConfig} />);
    expect(screen.getByText("Comped beta invite")).toBeTruthy();
    expect(screen.queryByText(/Status:/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage billing" })).toBeNull();
  });

  test("with no plan at all it says None and offers both subscriptions", () => {
    render(<BillingOverview plan={null} sub={null} tierConfig={tierConfig} />);
    const current = screen.getByText("Current plan", { selector: "div" }).parentElement!;
    expect(within(current).getByText("None")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Subscribe to Standard" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Subscribe to Pro" })).toBeTruthy();
  });
});
