"use client";

import { ArrowRight } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import type { TierGateNotice } from "@/lib/rolefit/tierGate";

// Bottom-of-screen tier-gate upsell notice (402 subscribe / 429 monthly allowance /
// 409 daily review budget). A gate rejection is an upgrade moment, not a failure, so it is
// a floating card (board-layout.css) with the message, a link to /billing and Dismiss, not an
// error. Only the message is announced.
export function UpsellNotice({
  notice,
  onDismiss,
}: {
  notice: TierGateNotice;
  onDismiss: () => void;
}) {
  return (
    <HStack data-testid="upsell-notice" gap={4} vAlign="center" wrap="wrap" className="board-upsell">
      <span role="status" aria-live="polite" className="board-upsell__message">
        <Text weight="semibold">{notice.message}</Text>
      </span>
      <Link href="/billing" isStandalone weight="bold">
        <HStack as="span" gap={1} vAlign="center">{notice.cta} <Icon icon={ArrowRight} size="sm" /></HStack>
      </Link>
      <Button variant="ghost" label="Dismiss" onClick={onDismiss} />
    </HStack>
  );
}
