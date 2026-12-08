"use client";

import { useId, useState } from "react";
import { Menu } from "lucide-react";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { MobileNav } from "@astryxdesign/core/MobileNav";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import type { AppRoute, NavItem } from "./AppHeader";

// The collapsed primary nav: a menu button that opens Astryx's MobileNav drawer (a modal
// dialog holding a navigation landmark; it traps focus, closes on Escape or the backdrop
// and returns focus to the button). Its items come from AppHeader's NAV, the one list
// both navigations render. Shown below 1280px only (components/shell/shell-layout.css).
export function AppNavMenu({ items, current }: { items: readonly NavItem[]; current?: AppRoute }) {
  const [open, setOpen] = useState(false);
  const drawerId = useId();

  return (
    <div className="shell-nav-narrow">
      <IconButton
        label="Open navigation"
        icon={<Icon icon={Menu} />}
        variant="ghost"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={drawerId}
        onClick={() => setOpen((value) => !value)}
      />
      <MobileNav id={drawerId} isOpen={open} onOpenChange={setOpen} label="Navigation" header="Rolefit" side="end">
        {items.map((item) => (
          <SideNavItem
            key={item.key}
            href={item.href}
            label={item.label}
            isSelected={current === item.key}
            onClick={() => setOpen(false)}
          />
        ))}
      </MobileNav>
    </div>
  );
}
