"use client";

import type { MouseEvent, ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import "./section-links.css";

export type SectionLink = {
  key: string;
  label: string;
  href: string;
  /** The link to where the person is now: marked `aria-current="page"`, in the heavier weight with its underline. */
  current?: boolean;
  icon?: ReactNode;
  /** Only from a client component: a function cannot be passed from a server component (the admin sub-nav is one). */
  onClick?: (event: MouseEvent) => void;
};

/**
 * A row of links in a `nav` landmark: the old page's section and sub-navigation, which was plain anchors with
 * `aria-current="page"` on the current one. Not an Astryx TabList: those are tabs, which promise a panel to switch
 * to, and these have none (every link goes to another page or another place on this one). The links are Astryx
 * link Buttons (a real `href`, so they work without script), 44px targets, the tab look drawn by
 * components/ui/section-links.css from the theme's tokens.
 */
export function SectionLinks({ label, items, className }: { label: string; items: SectionLink[]; className?: string }) {
  return (
    <nav
      aria-label={label}
      className={["section-links", className].filter(Boolean).join(" ")}
      // A link that takes focus while part of it is outside the strip (it scrolls sideways when it is wider than its
      // place) is brought fully in; the browser leaves it partly clipped.
      onFocus={(event) => {
        if (event.target instanceof HTMLElement && typeof event.target.scrollIntoView === "function") event.target.scrollIntoView({ inline: "nearest", block: "nearest" });
      }}
    >
      <div className="section-links__list">
        {items.map((item) => (
          <Button
            key={item.key}
            variant="ghost"
            label={item.label}
            href={item.href}
            icon={item.icon}
            aria-current={item.current ? "page" : undefined}
            className="section-links__item"
            onClick={item.onClick}
          />
        ))}
      </div>
    </nav>
  );
}
