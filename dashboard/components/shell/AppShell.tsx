import type { ReactNode } from "react";
import { AppShell as AstryxAppShell } from "@astryxdesign/core/AppShell";

/**
 * The frame around every signed-in page: Astryx's AppShell with the page's header
 * (AppHeader, a TopNav) in its top-nav slot and the page in its main landmark. The shell
 * owns <main>, so pages render their content without one.
 *
 * Astryx's own mobile bar is off (`mobileNav={false}`): AppHeader collapses its links
 * into a menu button and a MobileNav drawer below 1280px itself, so the same header also
 * works on the board, which composes AppHeader without this shell.
 *
 * `height` "auto" lets the page grow and scroll with the window; "fill" holds the shell
 * to the viewport with the content scrolling inside it (the agent page).
 */
export function AppShell({
  header,
  children,
  className,
  height = "auto",
}: {
  header: ReactNode;
  children: ReactNode;
  className?: string;
  height?: "auto" | "fill";
}) {
  return (
    <AstryxAppShell
      data-testid="app-shell"
      className={className}
      topNav={header}
      mobileNav={false}
      variant="wash"
      height={height}
    >
      {children}
    </AstryxAppShell>
  );
}
