"use client";

import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import type { ConfirmDescriptor } from "@/lib/agent/actions/intents";

/**
 * The one UI for tool approvals and high-risk intents (plan Task 1.20, spec section 10
 * "Non-generative confirmation"). Every word comes from the descriptor that
 * describeConfirmation built from database values and fixed labels: the title, the
 * lines, the proposed values and the confirm button. The proposed values (what the
 * user is approving) sit under a fixed "Proposed" label, apart from the database lines,
 * as plain text. Only "Cancel" is this component's own.
 */
export function ConfirmCard({
  descriptor,
  onApprove,
  onDeny,
  busy = false,
}: {
  descriptor: ConfirmDescriptor;
  onApprove: () => void;
  onDeny: () => void;
  busy?: boolean;
}) {
  const proposed = descriptor.proposed ?? [];
  return (
    <Card padding={4} className="agent-confirm" role="group" aria-label={descriptor.title} data-agent="confirm">
      <Heading level={2} className="agent-confirm__title">{descriptor.title}</Heading>
      {descriptor.lines.length > 0 && (
        <ul className="agent-confirm__lines">
          {descriptor.lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      {proposed.length > 0 && (
        <div className="agent-confirm__proposed">
          <Text as="p" type="supporting" color="secondary" weight="semibold">Proposed</Text>
          <ul className="agent-confirm__lines">
            {proposed.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      <HStack gap={2} wrap="wrap">
        <Button
          label={descriptor.confirmLabel}
          aria-label={busy ? "Working" : undefined}
          variant={descriptor.danger ? "destructive" : "primary"}
          onClick={onApprove}
          isDisabled={busy}
          isLoading={busy}
        />
        <Button label="Cancel" variant="secondary" onClick={onDeny} isDisabled={busy} />
      </HStack>
    </Card>
  );
}
