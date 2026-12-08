import type { Metadata } from "next";
import { requireUserId, getUserClaims } from "@/lib/auth";
import { getSubscription, getViewerPlan } from "@/lib/subscriptions";
import { loadTierConfig } from "@/lib/tierConfig";
import { SlimHeader } from "@/components/rolefit/SlimHeader";
import { AppShell } from "@/components/shell/AppShell";
import { BillingOverview } from "@/components/billing/BillingOverview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Billing · Rolefit" };

export default async function BillingPage() {
  const userId = await requireUserId();
  const claims = await getUserClaims();
  const [sub, plan, tierConfig] = await Promise.all([
    getSubscription(userId),
    getViewerPlan(userId, claims?.email ?? null),
    loadTierConfig(),
  ]);

  return (
    <AppShell header={<SlimHeader current="billing" />}>
      <BillingOverview plan={plan} sub={sub} tierConfig={tierConfig} />
    </AppShell>
  );
}
