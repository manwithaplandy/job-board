import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { DangerZone, type DeleteAction } from "@/components/account/DangerZone";
import { AppearanceToggle } from "@/components/theme/AppearanceToggle";

export function AccountSettings({ deleteAction, exportHref }: { deleteAction?: DeleteAction; exportHref?: string }) {
  return (
    <VStack gap={6}>
      <Card role="region" aria-labelledby="plan-billing-heading">
        <VStack gap={3} align="start">
          <Heading level={2} id="plan-billing-heading">Plan &amp; billing</Heading>
          <Text as="p" color="secondary">View your current plan, payment details, and billing history.</Text>
          <Button href="/billing" variant="secondary" label="Manage plan and billing" />
        </VStack>
      </Card>

      <Card id="appearance" role="region" aria-labelledby="appearance-heading">
        <VStack gap={3} align="start">
          <Heading level={2} id="appearance-heading">Appearance</Heading>
          <Text as="p" color="secondary">
            Choose how Rolefit looks on this device. Your selection is stored only in this browser.
          </Text>
          <AppearanceToggle />
        </VStack>
      </Card>

      <Card role="region" aria-labelledby="data-privacy-heading">
        <VStack gap={3}>
          <Heading level={2} id="data-privacy-heading">Data &amp; privacy</Heading>
          <Text as="p" color="secondary">
            Download a copy of your data or permanently remove your Rolefit account.
          </Text>
        </VStack>
      </Card>

      <section role="region" aria-label="Danger zone">
        <DangerZone deleteAction={deleteAction} exportHref={exportHref} />
      </section>
    </VStack>
  );
}
