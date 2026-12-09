import { SectionLinks } from "@/components/ui/SectionLinks";

// Shared admin sub-nav (Tenants · Invites · Classification). Rendered ONLY inside already-
// isAdmin-gated /admin/* pages, so it advertises nothing to non-admins — the
// unadvertised-route convention holds: no public-header or AccountMenu link
// points at /admin/*. It is page navigation: a nav landmark of links, `aria-current="page"` on the current one
// (the old page's markup; no tab roles, as there are no panels to switch).

export type AdminSection = "tenants" | "invites" | "classification";

const LINKS: { section: AdminSection; label: string; href: string }[] = [
  { section: "tenants", label: "Tenants", href: "/admin/tenants" },
  { section: "invites", label: "Invites", href: "/admin/invites" },
  { section: "classification", label: "Classification", href: "/admin/classification" },
];

export function AdminNav({ active }: { active: AdminSection }) {
  return (
    <SectionLinks
      label="Admin sections"
      items={LINKS.map(({ section, label, href }) => ({ key: section, label, href, current: section === active }))}
    />
  );
}
