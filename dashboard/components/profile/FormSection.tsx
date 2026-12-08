import type { ReactNode } from "react";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { VStack } from "@astryxdesign/core/VStack";

/** One card of a profile form: a labelled region with its heading, its content stacked beneath. */
export function FormSection({ id, title, variant, children }: { id: string; title: string; variant?: "muted"; children: ReactNode }) {
  return (
    <Card role="region" aria-labelledby={id} variant={variant}>
      <VStack gap={4}>
        <Heading level={2} id={id}>{title}</Heading>
        {children}
      </VStack>
    </Card>
  );
}
