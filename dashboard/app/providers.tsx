"use client";
import type { ComponentProps } from "react";
import NextLink from "next/link";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { LinkProvider } from "@astryxdesign/core/Link";
import { ThemeProvider } from "@/components/theme/ThemeProvider";

/**
 * Next's Link for every Astryx link (Link, Button with href, Tab, SideNavItem, ...): a
 * client-side navigation that never prefetches. A prefetch of one of this app's pages is a
 * function invocation, and a header of six destinations made six of them on every page
 * view; main turned prefetch off on each nav link and thread link by hand (#89), and this
 * is the one place those links pass through now. Astryx hands its link component only the
 * href, ref, class, style, handlers and children, so the switch cannot be set per link.
 */
export function AppLink(props: ComponentProps<typeof NextLink>) {
  return <NextLink {...props} prefetch={false} />;
}

/**
 * The Astryx root: the appearance choice and the Sunny side theme (ThemeProvider, which
 * renders "system" first, as the static HTML is, and takes the reader's choice from the
 * `rolefit-theme` cookie before paint), Next's Link for every Astryx link, and the layer
 * root that holds toasts (useAppToast). "system" leaves `<html>` without `data-theme`, so
 * the theme's light-dark() values follow the OS in CSS alone. Every toast is an Astryx
 * toast in that layer root: nothing else is mounted for them.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <LinkProvider component={AppLink}>
        <LayerProvider>{children}</LayerProvider>
      </LinkProvider>
    </ThemeProvider>
  );
}
