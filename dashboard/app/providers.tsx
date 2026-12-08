"use client";
import NextLink from "next/link";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { LinkProvider } from "@astryxdesign/core/Link";
import { Theme } from "@astryxdesign/core/theme";
import { sunnyTheme } from "@/themes/sunny/built/sunny";
import type { ThemeChoice } from "@/lib/theme";

/**
 * The Astryx root: the Sunny side theme in the mode the server read from the
 * `rolefit-theme` cookie, Next's Link for every Astryx link, and the layer root that
 * holds toasts. `initialChoice` "system" leaves `<html>` without `data-theme`, so the
 * theme's light-dark() values follow the OS in CSS alone.
 */
export function Providers({ initialChoice, children }: { initialChoice: ThemeChoice; children: React.ReactNode }) {
  return (
    <Theme theme={sunnyTheme} mode={initialChoice}>
      <LinkProvider component={NextLink}>
        <LayerProvider>{children}</LayerProvider>
      </LinkProvider>
    </Theme>
  );
}
