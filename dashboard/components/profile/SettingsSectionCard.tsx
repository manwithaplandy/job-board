import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

interface SettingsSectionCardProps {
  title: string;
  status: string;
  summary: string;
  explanation: string;
  href: string;
  actionLabel: string;
}

export function SettingsSectionCard({ title, status, summary, explanation, href, actionLabel }: SettingsSectionCardProps) {
  const variant = status === "Ready" ? "success" : status === "Optional" ? "neutral" : "warning";
  return (
    <Card role="article">
      <VStack gap={4} height="100%" justify="between" align="start">
        <VStack gap={4} width="100%">
          <HStack justify="between" align="start" gap={3}>
            <Heading level={2}>{title}</Heading>
            <Badge variant={variant} label={status} />
          </HStack>
          <VStack gap={1}>
            <Text as="p" weight="bold">{summary}</Text>
            <Text as="p" color="secondary">{explanation}</Text>
          </VStack>
        </VStack>
        <Link href={href} isStandalone>{actionLabel}</Link>
      </VStack>
    </Card>
  );
}
