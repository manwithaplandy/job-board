import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ManageBillingButton } from "@/components/billing/BillingActions";
import { TierCard } from "@/components/billing/TierCard";
import { PageHeader } from "@/components/ui/Navigation";
import { PLAN_LABEL, type Plan } from "@/lib/entitlements";
import type { SubscriptionRow } from "@/lib/subscriptions";
import type { TierConfig } from "@/lib/tierConfig";
import "./billing-layout.css";

/** The billing page's content: the viewer's plan and status, then the two plans to choose from. */
export function BillingOverview({ plan, sub, tierConfig }: { plan: Plan | null; sub: SubscriptionRow | null; tierConfig: TierConfig }) {
  const renewal = sub?.current_period_end
    ? new Date(sub.current_period_end).toLocaleDateString()
    : null;

  return (
    <VStack hAlign="center" className="billing-page">
      <VStack gap={4} width="min(100%, var(--content-reading))">
        <PageHeader
          title="Billing"
          description="Your plan sets a per-day review budget, the review model, and your monthly résumé / cover-letter allowance."
        />

        <Card>
          <HStack justify="between" align="center" gap={4} wrap="wrap">
            <VStack gap={1}>
              <Text as="div" type="supporting">Current plan</Text>
              <Text as="div">
                {plan ? PLAN_LABEL[plan] : "None"}
                {plan && !sub?.plan && (
                  <> <Badge variant="highlight" label="Comped beta invite" /></>
                )}
              </Text>
              {sub && (
                <Text as="div" type="supporting">
                  Status: <Badge variant={sub.status === "active" ? "success" : "warning"} label={sub.status} />
                  {renewal && ` · ${sub.cancel_at_period_end ? "ends" : "renews"} ${renewal}`}
                </Text>
              )}
            </VStack>
            {sub?.stripe_customer_id && <ManageBillingButton />}
          </HStack>
        </Card>

        <div className="billing-plan-grid">
          <TierCard plan="standard" currentPlan={plan}
            entitlements={tierConfig.entitlements} prices={tierConfig.prices} />
          <TierCard plan="pro" currentPlan={plan}
            entitlements={tierConfig.entitlements} prices={tierConfig.prices} />
        </div>

        <Text as="div" type="supporting">
          Downgrading keeps your current benefits until the period ends. If you save a
          premium model on a plan that no longer includes it, reviews fall back to the
          standard model automatically — nothing breaks.
        </Text>
      </VStack>
    </VStack>
  );
}
