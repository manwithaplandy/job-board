import { expect, test, type Locator } from "@playwright/test";
import { LONG_TAB_LABELS } from "../../components/agent/agentPageFixtureStates";

const LONG_TABS = "/ui-gallery/agent?state=agent-page-workspace-long-tabs";

// A label may be partway out of the scroller. Ask the browser for the part inside its
// clipping ancestors. A paint mask (round 1) alone leaves that box under the arrow.
async function visibleLabels(labels: Locator) {
  const boxes = await labels.evaluateAll((nodes) => new Promise<{ label: string; left: number; right: number; height: number }[]>((resolve) => {
    const observer = new IntersectionObserver((entries) => {
      observer.disconnect();
      resolve(entries.map(({ target, intersectionRect: { left, right, height } }) => ({ label: target.textContent!, left, right, height })));
    });
    for (const node of nodes) observer.observe(node);
  }));
  expect(boxes).toHaveLength(LONG_TAB_LABELS.length);
  return boxes.filter(({ left, right, height }) => right > left && height > 0);
}

for (const mode of ["light", "dark"] as const) {
  test.describe(`workspace tab overflow (${mode})`, () => {
    test.use({ colorScheme: mode });
    for (const width of [768, 900, 1024]) {
      test(`at ${width} both arrows clear every visible tab label`, async ({ page, context, baseURL }) => {
        await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
        await page.setViewportSize({ width, height: 900 });
        await page.goto(LONG_TABS, { waitUntil: "networkidle" });
        const strip = page.getByRole("tablist", { name: "Workspace" });
        // Astryx also renders an aria-hidden copy to reserve the selected weight.
        const labels = strip.getByRole("tab").locator("span > span:not([aria-hidden])");
        await expect(labels).toHaveText(LONG_TAB_LABELS);
        const arrow = (side: "left" | "right") => strip.locator("..").locator(`> button:has(.lucide-chevron-${side})`);

        // The harness opens on its last tab. Scroll back through the middle to the first.
        for (const position of ["end", "middle", "start"] as const) {
          if (position !== "end") {
            await strip.evaluate((el, middle) => el.scrollTo({
              left: middle ? (el.scrollWidth - el.clientWidth) / 2 : 0, behavior: "instant",
            }), position === "middle");
          }
          const sides = (["left", "right"] as const).filter((side) => side === "left" ? position !== "start" : position !== "end");
          await expect(strip.locator("..").locator("> button")).toHaveCount(sides.length);
          for (const side of sides) await expect(arrow(side)).toBeVisible();
          const visible = await visibleLabels(labels);
          expect(visible.length).toBeGreaterThan(0);
          if (position !== "middle") {
            expect(visible.map(({ label }) => label)).toContain(position === "start" ? LONG_TAB_LABELS[0] : LONG_TAB_LABELS.at(-1));
          }
          const viewport = (await strip.boundingBox())!;
          for (const side of sides) {
            const box = (await arrow(side).boundingBox())!;
            const overlaps = visible.filter(({ left, right }) => left < box.x + box.width && right > box.x);
            expect.soft(overlaps, `${position}: ${side} arrow [${box.x}, ${box.x + box.width}] overlaps labels`).toEqual([]);
            const gap = side === "left" ? viewport.x - (box.x + box.width) : box.x - (viewport.x + viewport.width);
            expect.soft(gap, `${position}: space between the ${side} arrow and the scrollport`).toBeGreaterThan(0);
          }
        }
      });
    }
  });
}

test.describe("workspace tabs on a touch-only phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  for (const mode of ["light", "dark"] as const) {
    test(`the selected label fits on entry and after keyboard navigation (${mode})`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
      await page.goto(LONG_TABS, { waitUntil: "networkidle" });
      const strip = page.getByRole("tablist", { name: "Workspace" });
      const selected = strip.getByRole("tab", { selected: true });
      const label = selected.locator("span > span:not([aria-hidden])");
      for (const key of ["initial", "Home", "End"]) {
        if (key !== "initial") {
          await selected.press(key);
          await page.keyboard.press("Enter");
        }
        await expect(label).toHaveText(key === "Home" ? LONG_TAB_LABELS[0] : LONG_TAB_LABELS.at(-1)!);
        await expect(label).toBeInViewport({ ratio: 0.999, timeout: 2000 });
        // A mask is paint only. An intersection check cannot tell if it fades the final digits.
        await expect(strip).toHaveCSS("mask-image", "none");
      }
    });
  }

  test("hidden arrows take no room away from the labels", async ({ page }) => {
    await page.goto(LONG_TABS, { waitUntil: "networkidle" });
    const strip = page.getByRole("tablist", { name: "Workspace" });
    await strip.evaluate((el) => el.scrollTo({ left: (el.scrollWidth - el.clientWidth) / 2, behavior: "instant" }));
    const arrows = strip.locator("..").locator("> button");
    await expect(arrows).toHaveCount(2);
    await expect(arrows.first()).toBeHidden();
    await expect(arrows.last()).toBeHidden();
    const widths = await strip.evaluate((el) => ({ strip: el.clientWidth, wrapper: el.parentElement!.clientWidth }));
    expect(widths.strip).toBe(widths.wrapper);
  });
});
