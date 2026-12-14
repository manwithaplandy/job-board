import type { ReactNode } from "react";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import "./native-layout.css";

// Pieces every Reactive Native section shares (spec 09 S4).

/** One section: a labelled region, its parts spaced evenly. */
export function NativeSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <VStack as="section" gap={3} aria-label={label}>
      {children}
    </VStack>
  );
}

/** A fixed line where live data could not be drawn, or a list is empty (liveStates.ts). */
export function NativeEmpty({ children }: { children: ReactNode }) {
  return (
    <Text as="p" type="supporting" color="secondary">
      {children}
    </Text>
  );
}

/** Agent-written text under a section (a verdict, a takeaway): a plain paragraph. */
export function NativeVerdict({ children }: { children: ReactNode }) {
  return (
    <Text as="p" className="native-plain-text">
      {children}
    </Text>
  );
}
