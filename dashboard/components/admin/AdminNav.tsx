"use client";

import { Tab, TabList } from "@astryxdesign/core/TabList";

// Shared admin sub-nav (Tenants · Invites · Classification). Rendered ONLY inside already-
// isAdmin-gated /admin/* pages, so it advertises nothing to non-admins — the
// unadvertised-route convention holds: no public-header or AccountMenu link
// points at /admin/*. Each tab is a plain link to its console (a page change, so the strip's
// own onChange has nothing to do).

export type AdminSection = "tenants" | "invites" | "classification";

const LINKS: { section: AdminSection; label: string; href: string }[] = [
  { section: "tenants", label: "Tenants", href: "/admin/tenants" },
  { section: "invites", label: "Invites", href: "/admin/invites" },
  { section: "classification", label: "Classification", href: "/admin/classification" },
];

export function AdminNav({ active }: { active: AdminSection }) {
  return (
    <TabList aria-label="Admin sections" value={active} onChange={() => {}}>
      {LINKS.map(({ section, label, href }) => (
        <Tab key={section} value={section} href={href} label={label} />
      ))}
    </TabList>
  );
}
