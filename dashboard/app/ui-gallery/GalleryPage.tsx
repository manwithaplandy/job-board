import type { ComponentProps, ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import "./gallery-layout.css";

// The page every review gallery and test harness under /ui-gallery stands on (the primitive gallery, the sandbox
// harness, the surface replay): one `main` landmark, a centred column, Astryx parts. The gallery pages are outside
// the app shell, so this is their one main. (Pages inside the shell render no main of their own.)

type StackProps = Omit<ComponentProps<typeof VStack>, "as" | "children">;

/** The gallery page's one `main`. `data-*` attributes pass through to it (the specs find a harness by them). */
export function GalleryPage({ children, className, ...rest }: StackProps & { children: ReactNode }) {
  return (
    <VStack as="main" gap={6} className={["gallery-page", className].filter(Boolean).join(" ")} {...rest}>
      {children}
    </VStack>
  );
}

/** A harness page's heading and the sentence under it. */
export function GalleryIntro({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <VStack gap={2}>
      <Heading level={1}>{title}</Heading>
      {children && <Text as="p" color="secondary">{children}</Text>}
    </VStack>
  );
}

/** A gallery's column of views or rows. */
export function GalleryStack({ children, className, ...rest }: Omit<ComponentProps<typeof VStack>, "children"> & { children: ReactNode }) {
  return (
    <VStack gap={4} className={["gallery-stack", className].filter(Boolean).join(" ")} {...rest}>
      {children}
    </VStack>
  );
}
