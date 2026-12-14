// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ENTITLEMENTS, PLAN_PRICE_USD, type Plan } from "@/lib/entitlements";
import { TierCard } from "@/components/billing/TierCard";

afterEach(cleanup);

describe("TierCard plan identity", () => {
  test.each<Plan>(["standard", "pro"])("keeps %s identity separate from current status", (plan) => {
    render(<TierCard plan={plan} currentPlan={plan} entitlements={ENTITLEMENTS} prices={PLAN_PRICE_USD} />);
    expect(screen.getByRole("heading", { name: plan === "pro" ? "Pro" : "Standard" })).toBeTruthy();
    // The status badge and the disabled button both read "Current plan".
    expect(screen.getAllByText("Current plan").filter((element) => !element.closest("button"))).toHaveLength(1);
  });
});
