import type { ComponentType, ReactNode } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState as AstryxEmptyState, type EmptyStateProps } from "@astryxdesign/core/EmptyState";
import { HStack } from "@astryxdesign/core/HStack";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { SupportLink, supportEmail } from "@/components/SupportLink";

// The app's state composites on Astryx parts. Their names and props are the ones every
// screen already calls; the props Astryx has no counterpart for are mapped in place.

type AlertTone = "info" | "success" | "warning" | "danger";
const BANNER_STATUS = { info: "info", success: "success", warning: "warning", danger: "error" } as const;

/** A heading inside a Banner's title slot: the old h2, in the banner's own type. */
function BannerHeading({ children }: { children: ReactNode }) {
  return <Text as="h2" type="inherit" color="inherit" weight="semibold">{children}</Text>;
}

/**
 * An inline message: Astryx Banner. `danger` is an urgent alert (role="alert", which
 * Banner puts on the message alone); the other tones are polite status messages. With a
 * title, the title is the banner's heading and the children its description; without
 * one, the children are the banner's message. `action` sits at the banner's end.
 */
export function Alert({
  tone = "info",
  title,
  children,
  action,
  className,
}: {
  tone?: AlertTone;
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <Banner
      status={BANNER_STATUS[tone]}
      role={tone === "danger" ? "alert" : "status"}
      title={title ? <BannerHeading>{title}</BannerHeading> : children}
      description={title ? children : undefined}
      endContent={action}
      className={className}
    />
  );
}

// Astryx types EmptyState's title and description as strings, but renders both as
// children (a heading and a div), so the app's rich descriptions (a sentence with a link)
// still render. Widened here rather than cast at every caller.
const RichEmptyState = AstryxEmptyState as ComponentType<
  Omit<EmptyStateProps, "title" | "description"> & { title: ReactNode; description?: ReactNode }
>;

/** Nothing to show yet: Astryx EmptyState, titled with an h2. `compact` is its compact variant. */
export function EmptyState({
  title,
  description,
  action,
  className,
  compact = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <RichEmptyState
      title={title}
      description={description}
      actions={action}
      isCompact={compact}
      headingLevel={2}
      className={className}
    />
  );
}

/** Work in progress: a spinner beside its label, announced politely as a status. */
export function LoadingState({ label, className }: { label: string; className?: string }) {
  return (
    <HStack
      role="status"
      aria-label={label}
      aria-live="polite"
      gap={3}
      justify="center"
      align="center"
      minHeight={96}
      className={className}
    >
      {/* Decorative: the status carries the label. */}
      <span aria-hidden="true"><Spinner size="lg" /></span>
      <Text type="supporting">{label}</Text>
    </HStack>
  );
}

/**
 * Something failed where content should be: an error Banner, an urgent alert, with the
 * recovery action at its end and the incident reference below.
 */
export function ErrorState({
  title,
  description,
  action,
  reference,
  className,
}: {
  title: ReactNode;
  description: ReactNode;
  action?: ReactNode;
  reference?: ReactNode;
  className?: string;
}) {
  return (
    <Banner
      status="error"
      role="alert"
      title={<BannerHeading>{title}</BannerHeading>}
      description={description}
      endContent={action}
      collapsible={false}
      className={className}
    >
      {reference ? <Text type="supporting">{reference}</Text> : undefined}
    </Banner>
  );
}

/** The heading of an entry or reading card: the Rolefit eyebrow, the h1, a line below it. */
function ShellHeading({ title, description, size }: { title: ReactNode; description?: ReactNode; size: "2xl" | "3xl" }) {
  return (
    <VStack gap={2}>
      <Text type="label" color="accent" weight="bold">Rolefit</Text>
      <Text as="h1" size={size} weight="bold">{title}</Text>
      {description && <Text as="p" color="secondary">{description}</Text>}
    </VStack>
  );
}

/** The entry pages' footer: Terms, Privacy and, when configured, Support. Each is a standalone 44px link. */
export function EntryFooterLinks() {
  const dot = <Text aria-hidden="true" color="secondary">·</Text>;
  return (
    <HStack gap={2} align="center" justify="center" wrap="wrap">
      <Link href="/terms" isStandalone weight="semibold">Terms</Link>
      {dot}
      <Link href="/privacy" isStandalone weight="semibold">Privacy</Link>
      {supportEmail() && <>{dot}<SupportLink label="Support" /></>}
    </HStack>
  );
}

/** A signed-out page (sign in, sign up, reset, onboarding, the error page): one centred card. */
export function EntryShell({
  title,
  description,
  children,
  footer,
  wide = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <VStack as="main" data-testid="entry-shell" data-entry-shell="" minHeight="100vh" hAlign="center" vAlign="center" paddingBlock={8} paddingInline={4}>
      <Card width={wide ? "var(--content-form)" : 420} maxWidth="100%" padding={6}>
        <VStack gap={6}>
          <ShellHeading title={title} description={description} size="2xl" />
          <VStack gap={4}>{children}</VStack>
          {footer && (
            <VStack gap={4}>
              <Divider />
              <footer>{footer}</footer>
            </VStack>
          )}
        </VStack>
      </Card>
    </VStack>
  );
}

/** A long-form page (privacy, terms): one reading-width card of prose. */
export function ReadingShell({
  title,
  meta,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <VStack as="main" minHeight="100vh" hAlign="center" paddingBlock={10} paddingInline={4}>
      <Card width="var(--content-reading)" maxWidth="100%" padding={6}>
        <VStack gap={5}>
          <ShellHeading title={title} description={meta} size="3xl" />
          <Divider />
          {/* The page's own prose: Astryx Heading, Text, List and Link, as the page writes it. */}
          <article data-reading="">{children}</article>
        </VStack>
      </Card>
    </VStack>
  );
}
