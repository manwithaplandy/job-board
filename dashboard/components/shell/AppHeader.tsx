"use client";

import { useId, useState, type ReactNode } from "react";
import { Link } from "@astryxdesign/core/Link";
import { TopNav, TopNavItem } from "@astryxdesign/core/TopNav";
import { AccountMenu } from "@/components/rolefit/AccountMenu";
import { AppNavDrawer, AppNavMenuButton } from "./AppNavMenu";

export type AppRoute =
  | "agent"
  | "shortlist"
  | "applications"
  | "looking-for"
  | "documents"
  | "analytics"
  // Not in the primary nav: "board" is the public board a signed-out visitor sees at the
  // home page, and "What I'm looking for" links to Companies.
  | "board"
  | "companies"
  | "profile"
  | "billing"
  | "admin";

export interface NavItem {
  key: AppRoute;
  href: string;
  label: string;
}

// The primary destinations (plan Task 1.23), shared by the desktop nav and the mobile
// menu so the two cannot drift.
const NAV: readonly NavItem[] = [
  { key: "agent", href: "/", label: "Agent" },
  { key: "shortlist", href: "/shortlist", label: "Shortlist" },
  { key: "applications", href: "/applications", label: "Applications" },
  { key: "looking-for", href: "/looking-for", label: "Looking for" },
  { key: "documents", href: "/documents", label: "Documents" },
  { key: "analytics", href: "/analytics", label: "Analytics" },
];

export interface AppHeaderProps {
  current?: AppRoute;
  email: string | null;
  isAdmin?: boolean;
  center?: ReactNode;
  actions?: ReactNode;
  /** Kept for callers (the board on a narrow screen). The TopNav lays itself out by width. */
  compact?: boolean;
  showAccount?: boolean;
  showNavigation?: boolean;
}

/** The brand: the marigold disc with its dark centre, and the wordmark. Links home. */
function Brand({ isCurrent }: { isCurrent: boolean }) {
  return (
    <Link
      href="/"
      label="Rolefit home"
      aria-current={isCurrent ? "page" : undefined}
      color="primary"
      type="large"
      weight="bold"
      isStandalone
    >
      <span className="shell-logo" aria-hidden="true" />
      Rolefit
    </Link>
  );
}

/**
 * The header of every signed-in page: an Astryx TopNav named "Primary" holding the brand,
 * the six destinations, the page's own controls and the account menu. Below 1280px the
 * destinations move into a menu button that opens a MobileNav drawer (AppNavMenu); the
 * switch is CSS (components/shell/shell-layout.css), so the first paint is already right.
 * The drawer renders after the TopNav, not inside it, so its navigation landmark is a
 * sibling of the Primary one. The public board shows no destinations (showNavigation is
 * false), so there the landmark is named "Site": "Primary" names the six destinations.
 */
export function AppHeader({ current, email, isAdmin = false, center, actions, showAccount = true, showNavigation = true }: AppHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerId = useId();
  return (
    <>
    <TopNav
      label={showNavigation ? "Primary" : "Site"}
      heading={<Brand isCurrent={current === "board"} />}
      startContent={showNavigation ? (
        <div className="shell-nav-wide">
          {NAV.map((item) => (
            <TopNavItem key={item.key} href={item.href} label={item.label} isSelected={current === item.key} />
          ))}
        </div>
      ) : undefined}
      centerContent={center}
      endContent={
        <>
          {actions}
          {showNavigation && <AppNavMenuButton open={menuOpen} drawerId={drawerId} onToggle={() => setMenuOpen((value) => !value)} />}
          {showAccount && (
            <AccountMenu
              email={email}
              isAdmin={isAdmin}
              current={current === "profile" || current === "billing" || current === "admin" ? current : undefined}
            />
          )}
        </>
      }
    />
    {showNavigation && <AppNavDrawer items={NAV} current={current} open={menuOpen} drawerId={drawerId} onOpenChange={setMenuOpen} />}
    </>
  );
}
