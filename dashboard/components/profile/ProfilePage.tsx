import type { ReactNode } from "react";
import { VStack } from "@astryxdesign/core/VStack";

/**
 * The column a profile page sits in, centred under the section tabs: the detail pages are
 * the form width, the profile overview the standard width. The page's own padding is the
 * layout's (profile-layout.css).
 */
export function ProfilePage({ width, children }: { width: "form" | "standard"; children: ReactNode }) {
  return (
    <VStack hAlign="center">
      <VStack gap={6} width={`min(100%, var(--content-${width}))`}>
        {children}
      </VStack>
    </VStack>
  );
}
