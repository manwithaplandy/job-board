import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { PLAN_LABEL, type Plan, type EntitlementMap } from "@/lib/entitlements";
import { SubscribeButton } from "@/components/billing/BillingActions";

// Model-agnostic slot copy: the premium slot unlocks any of the smarter frontier
// models for review (not a single named model); the cheap slot is the standard model.
const slotLabel = (slot: string) =>
  slot === "premium" ? "smarter frontier models" : "the standard review model";

export function TierCard({
  plan, currentPlan, entitlements, prices,
}: {
  plan: Plan;
  currentPlan: Plan | null;
  entitlements: EntitlementMap;
  prices: Record<Plan, number>;
}) {
  const ent = entitlements[plan];
  const caps = Object.entries(ent.stage2Models) as [keyof typeof ent.stage2Models, number][];
  return (
    <Card>
      <VStack gap={4} height="100%" justify="between">
        <VStack gap={3}>
          <HStack justify="between" align="center" gap={3} wrap="wrap">
            <Heading level={2}>{PLAN_LABEL[plan]}</Heading>
            {currentPlan === plan && <Badge variant="success" label="Current plan" />}
          </HStack>
          <HStack align="end" gap={1}>
            <Text as="span" type="display-3" weight="bold">${prices[plan]}</Text>
            <Text as="span" color="secondary" weight="semibold">/mo</Text>
          </HStack>
          <List listStyle="disc" density="compact">
            {caps.map(([slot, cap]) => (
              <ListItem key={slot} label={<Text as="span">{`${cap.toLocaleString()} reviews/day on ${slotLabel(slot)}`}</Text>} />
            ))}
            <ListItem label={<Text as="span">{`${ent.monthlyResume} résumés / mo`}</Text>} />
            <ListItem label={<Text as="span">{`${ent.monthlyCover} cover letters / mo`}</Text>} />
            <ListItem
              label={<Text as="span">{plan === "pro"
                ? "Reasoning effort up to High on résumé / cover-letter generation"
                : "Reasoning effort Off / Low on generation"}</Text>}
            />
          </List>
        </VStack>
        <SubscribeButton plan={plan} current={currentPlan === plan} />
      </VStack>
    </Card>
  );
}
