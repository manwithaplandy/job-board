"use client";

import { Menu } from "lucide-react";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { MobileNav } from "@astryxdesign/core/MobileNav";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import type { AppRoute, NavItem } from "./AppHeader";

// The collapsed primary nav, in two parts that AppHeader places apart: the menu button sits
// in the TopNav, and the drawer it opens (Astryx's MobileNav, a modal dialog holding its own
// navigation landmark; it traps focus, closes on Escape or the backdrop and returns focus to
// the button) is the TopNav's sibling, so the two navigation landmarks are never nested.
// Its items come from AppHeader's NAV, the one list both navigations render. Both parts are
// shown below 1280px only (components/shell/shell-layout.css).

export function AppNavMenuButton({ open, drawerId, onToggle }: { open: boolean; drawerId: string; onToggle: () => void }) {
  return (
    <div className="shell-nav-narrow">
      <IconButton
        label="Open navigation"
        icon={<Icon icon={Menu} />}
        variant="ghost"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={drawerId}
        onClick={(event) => {
          // WebKit taps don't focus buttons. Give the dialog a return target
          // before it opens, even when another link previously had focus.
          event.currentTarget.focus({ preventScroll: true });
          onToggle();
        }}
      />
    </div>
  );
}

export function AppNavDrawer({
  items,
  current,
  open,
  drawerId,
  onOpenChange,
}: {
  items: readonly NavItem[];
  current?: AppRoute;
  open: boolean;
  drawerId: string;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="shell-nav-narrow">
      <MobileNav id={drawerId} isOpen={open} onOpenChange={onOpenChange} label="Navigation" header="Rolefit" side="end">
        {items.map((item) => (
          <SideNavItem
            key={item.key}
            href={item.href}
            label={item.label}
            isSelected={current === item.key}
            onClick={() => onOpenChange(false)}
          />
        ))}
      </MobileNav>
    </div>
  );
}
