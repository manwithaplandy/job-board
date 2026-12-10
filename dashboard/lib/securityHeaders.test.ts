import { describe, expect, it } from "vitest";
// Next's own matcher for `headers()` sources. It is an internal module and may move on a
// Next upgrade; it is used anyway because a hand-written matcher could disagree with Next
// on exactly the edge this test is about (does "/" match only the home page?).
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import nextConfig, { SANDBOX_HOST_PATHS, headerRules } from "../next.config.mjs";
import { SANDBOX_LANES } from "../app/ui-gallery/sandbox-harness/fixtures";

type Rule = { source: string; headers: { key: string; value: string }[] };

/** The value Next sends for `key` on `path`: the last matching rule's (Next's documented override order). */
function sentValue(rules: Rule[], path: string, key: string): string | undefined {
  let value: string | undefined;
  for (const rule of rules) {
    if (getPathMatch(rule.source)(path) === false) continue;
    const header = rule.headers.find((h) => h.key === key);
    if (header) value = header.value;
  }
  return value;
}

describe("security headers", () => {
  it("applies the baseline headers to every path", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((rule) => rule.source === "/:path*");
    expect(all).toBeDefined();
    const byKey = Object.fromEntries(all!.headers.map((h) => [h.key, h.value]));
    expect(byKey["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(byKey["Content-Security-Policy"]).toContain("object-src 'none'");
    expect(byKey["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(byKey["X-Content-Type-Options"]).toBe("nosniff");
    expect(byKey["X-Frame-Options"]).toBe("DENY");
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("sandbox hosts get a later entry restating the full CSP plus frame-src 'none' (plan Task 2.7)", async () => {
    const rules = (await nextConfig.headers!()) as Rule[];
    const baseline = sentValue(rules, "/privacy", "Content-Security-Policy")!;
    expect(baseline).not.toContain("frame-src");
    // The render smoke's replay page (plan Task 2.11) mounts variant 3 frames too.
    // The agent page is the home page (plan Task 3.6).
    expect(SANDBOX_HOST_PATHS).toEqual(["/", SANDBOX_LANES["frame-src-none"], "/ui-gallery/surface-replay"]);
    for (const path of ["/", "/ui-gallery/sandbox-harness", "/ui-gallery/surface-replay"]) {
      const csp = sentValue(rules, path, "Content-Security-Policy");
      expect(csp, path).toBe(`${baseline}; frame-src 'none'`);
      // Only the CSP is overridden; the other baseline headers still apply.
      expect(sentValue(rules, path, "X-Frame-Options"), path).toBe("DENY");
    }
    // The harness's baseline-csp lane must keep the site-wide CSP: it exists to test the
    // host's own teardown when the parent does not stop a self-navigation.
    for (const path of ["/agent", "/board", "/shortlist", "/ui-gallery", "/ui-gallery/states/agent-empty", SANDBOX_LANES["baseline-csp"]]) {
      expect(sentValue(rules, path, "Content-Security-Policy"), path).toBe(baseline);
    }
    const lastIndex = rules.findIndex((r) => r.source === "/:path*");
    for (const source of SANDBOX_HOST_PATHS) expect(rules.findIndex((r) => r.source === source)).toBeGreaterThan(lastIndex);
  });

  it("/agent redirects to the home page, which keeps the query", async () => {
    const redirects = await nextConfig.redirects!();
    expect(redirects).toEqual([{ source: "/agent", destination: "/", permanent: false }]);
    // An exact source: a deeper /agent/... path is not a page and stays a 404.
    expect(getPathMatch(redirects[0].source)("/agent")).not.toBe(false);
    expect(getPathMatch(redirects[0].source)("/agent/threads/1")).toBe(false);
  });

  it("the fallback version without the entry (if frame-src blocks srcdoc) sends the baseline CSP everywhere", () => {
    const rules = headerRules(false) as Rule[];
    expect(rules.map((r) => r.source)).toEqual(["/:path*"]);
    expect(sentValue(rules, "/", "Content-Security-Policy")).not.toContain("frame-src");
    expect(headerRules(true).map((r) => r.source)).toEqual(["/:path*", ...SANDBOX_HOST_PATHS]);
  });
});
