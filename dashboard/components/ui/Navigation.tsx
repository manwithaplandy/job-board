"use client";

import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

/** A standalone link back to a parent page: an Astryx Link (a 44px control) with a back arrow. */
export function BackLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  const label = typeof children === "string" && children.toLowerCase().startsWith("back ")
    ? children
    : `Back to ${typeof children === "string" ? children : "previous page"}`;
  return (
    <Link href={href} label={label} className={className} isStandalone>
      <HStack as="span" gap={2} align="center"><Icon icon={ArrowLeft} size="sm" />{children}</HStack>
    </Link>
  );
}

/** The title block lives inside main. The shell supplies the page's one banner. */
export function PageHeader({ title, description, eyebrow, actions, className }: { title: ReactNode; description?: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <HStack justify="between" align="start" gap={6} wrap="wrap" className={className}>
      <VStack gap={2}>
        {eyebrow && <Text type="label" color="secondary" weight="bold">{eyebrow}</Text>}
        <Heading level={1}>{title}</Heading>
        {description && <Text as="p" color="secondary">{description}</Text>}
      </VStack>
      {actions && <HStack gap={3} align="center" justify="end" wrap="wrap">{actions}</HStack>}
    </HStack>
  );
}

/** A form's submit and cancel row, named for assistive technology. */
export function FormActions({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <HStack role="group" aria-label="Form actions" gap={3} align="center" justify="end" wrap="wrap" className={className}>
      {children}
    </HStack>
  );
}
