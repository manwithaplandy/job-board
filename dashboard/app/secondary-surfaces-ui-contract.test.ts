import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const root = process.cwd();
const source = (path: string) => readFileSync(join(root, path), "utf8");

describe("secondary surface design-system contract", () => {
  test("companies use shared headers, cards, fields, tabs, badges, and actions", () => {
    const files = [
      source("app/companies/page.tsx"),
      source("components/companies/CompaniesView.tsx"),
      source("components/companies/CompanyList.tsx"),
      source("components/companies/CompanyCard.tsx"),
      source("components/companies/CreditBanner.tsx"),
    ].join("\n");
    expect(files).toContain("<PageHeader");
    expect(files).toContain("<Card");
    expect(files).toContain("<TextInput");
    expect(files).toContain("<TabList");
    expect(files).toContain("<Badge");
    expect(files).toContain("<Button");
    expect(files).not.toMatch(/<button\b/);
    expect(files).not.toContain("⚠️");
  });

  test("billing uses shared cards, status badges, and 44px action primitives", () => {
    const files = [source("app/billing/page.tsx"), source("components/billing/BillingOverview.tsx"), source("components/billing/BillingActions.tsx")].join("\n");
    expect(files).toContain("<PageHeader");
    expect(files).toContain("<Card");
    expect(files).toContain("<Badge");
    expect(files).toContain("<Button");
    expect(files).not.toMatch(/<button\b/);
  });

  test("analytics uses shared headers, toggles and cards", () => {
    const files = [
      source("components/analytics/PipelineDashboard.tsx"),
      source("components/analytics/TrendCharts.tsx"),
      source("components/analytics/InfoTip.tsx"),
      source("components/analytics/Chart.tsx"),
      source("components/analytics/KpiStrip.tsx"),
    ].join("\n");
    expect(files).toContain("<PageHeader");
    expect(files).toContain("<SegmentedControl");
    expect(source("components/analytics/Chart.tsx")).not.toContain("const CARD:");
    expect(source("components/analytics/KpiStrip.tsx")).not.toContain('background: "var(--bg-surface)"');
    expect(files).not.toMatch(/<button\b/);
  });

  test("admin is built from Astryx parts: navigation links, fields, tables and copy actions", () => {
    const files = [
      source("components/admin/AdminNav.tsx"),
      source("components/admin/InviteGenerator.tsx"),
      source("components/admin/CopyButton.tsx"),
      source("components/admin/InvitesTable.tsx"),
      source("components/admin/TenantsTable.tsx"),
      source("app/admin/invites/page.tsx"),
      source("app/admin/tenants/page.tsx"),
    ].join("\n");
    expect(files).toContain("<SectionLinks");
    expect(files).not.toContain("<TabList");
    expect(files).not.toMatch(/<Tab\b/);
    expect(files).toContain("<TextInput");
    expect(files).toContain("<Table");
    expect(files).toContain("<Button");
    expect(files).toContain("<Icon");
    expect(files).not.toMatch(/<button\b/);
    expect(files).not.toMatch(/<main\b/);
    expect(files).not.toContain("✗");
  });
});
