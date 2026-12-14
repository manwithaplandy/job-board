import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { harnessPages, stateRoutes } from "./gallerySeal";
import { LIVE_DOCUMENT_PATH, openRevisionPreview } from "./liveDocument";

// Task M fix round 1, D8. axe-core over every gallery page: each /ui-gallery/states/[state] page the build
// prerendered and every view of every harness page (the lists gallery.spec.ts sweeps for writes), at 390 and 1440
// in light and dark. A finding axe rates serious or critical fails the page.
//
// `label-content-name-mismatch` (a control's accessible name must hold its visible label) is one of axe's
// experimental rules, off unless asked for; it is asked for here, because that is the class of fault this sweep was
// added to keep out.
//
// What it does not read: the inside of a sandboxed code view (an iframe axe cannot enter from the page; the
// render-smoke suite runs axe inside those frames). Each page is read as it loads. The live document is also
// read with its long revision expanded, since the nested scroll region only exists after two presses.

const AXE_SOURCE = readFileSync(createRequire(join(process.cwd(), "package.json")).resolve("axe-core/axe.min.js"), "utf8");
const WIDTHS = [1440, 390] as const;
const MODES = ["light", "dark"] as const;

/**
 * Findings left standing, each with its reason. A line is `<rule> <page pattern> <selector pattern>`; a finding it
 * matches is not reported. Kept empty unless a finding cannot be fixed here.
 */
const KNOWN: ReadonlyArray<{ rule: string; page: RegExp; target: RegExp; why: string }> = [];

type Finding = { rule: string; impact: string; target: string; detail: string };

/** The page has stopped moving: fonts are in, and no animation or transition that ends is still running. */
async function settled(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const ending = () => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity);
    for (let i = 0; i < 20 && ending().length > 0; i++) await Promise.all(ending().map((a) => a.finished.catch(() => undefined)));
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });
}

async function findings(page: Page): Promise<Finding[]> {
  // evaluate runs through the devtools protocol, so the page's CSP does not block it.
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async () => {
    type Check = { id: string; message?: string; data?: { contrastRatio?: number; expectedContrastRatio?: string; fgColor?: string; bgColor?: string } | null };
    type Node = { target: unknown[]; html: string; any?: Check[]; all?: Check[]; none?: Check[] };
    type Result = { violations: Array<{ id: string; impact: string | null; nodes: Node[] }> };
    const axe = (window as unknown as { axe: { run: (ctx: unknown, opts: unknown) => Promise<Result> } }).axe;
    const result = await axe.run(document, { resultTypes: ["violations"], rules: { "label-content-name-mismatch": { enabled: true } } });
    return result.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .flatMap((v) =>
        v.nodes.map((n) => {
          const contrast = (n.any ?? []).find((c) => c.id === "color-contrast")?.data;
          const el = document.querySelector(String(n.target[n.target.length - 1]));
          const detail = contrast
            ? `${contrast.contrastRatio}:1 (needs ${contrast.expectedContrastRatio}) ${contrast.fgColor} on ${contrast.bgColor}`
            : v.id === "label-content-name-mismatch"
              ? `name "${el?.getAttribute("aria-label") ?? ""}" shows "${(el?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60)}"`
              : n.html.replace(/\s+/g, " ").slice(0, 120);
          return { rule: v.id, impact: v.impact ?? "", target: n.target.map((t) => (Array.isArray(t) ? t.join(" ") : String(t))).join(" >>> "), detail };
        }),
      );
  });
}

test.describe("axe: no serious or critical finding on any gallery page", () => {
  test("the sweep has pages to read, and no exception that is not written down", () => {
    expect(stateRoutes().length).toBeGreaterThan(40);
    expect(harnessPages().length).toBeGreaterThan(40);
    for (const known of KNOWN) expect(known.why.length, `a reason for leaving ${known.rule} on ${known.page}`).toBeGreaterThan(20);
  });

  for (const path of [...stateRoutes(), ...harnessPages()]) {
    test(`${path}: light and dark, at 1440 and 390`, async ({ page, context, baseURL }) => {
      test.setTimeout(120_000);
      const found: string[] = [];
      for (const mode of MODES) {
        await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
        await page.emulateMedia({ colorScheme: mode });
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          // Each width is its own load: a page that picks its layout on mount is read as a visitor at that width gets it.
          const response = await page.goto(path, { waitUntil: "networkidle" });
          expect(response?.status(), `${path} answers`).toBe(200);
          await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute("data-theme")), { message: "the page took the mode" }).toBe(mode);
          const check = async (state: string) => {
            await settled(page);
            for (const f of await findings(page)) {
              if (KNOWN.some((k) => k.rule === f.rule && k.page.test(path) && k.target.test(f.target))) continue;
              found.push(`${mode} ${width} ${state}: ${f.impact} ${f.rule} at ${f.target}: ${f.detail}`);
            }
          };
          await check("on load");
          if (path === LIVE_DOCUMENT_PATH) {
            await openRevisionPreview(page);
            await check("expanded revision");
          }
        }
      }
      expect(found, `axe on ${path}`).toEqual([]);
    });
  }
});
