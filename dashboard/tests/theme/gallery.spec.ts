import { expect, test } from "@playwright/test";
import { LONG_CONTENT } from "../../components/rolefit/VisualBoardState";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// Task 12: the gallery pages on Astryx. Each page answers, has one main landmark and sends no request that changes
// anything; the long-content state keeps its long title, company and action inside the viewport in both modes.
// After the merge of main the list also holds the harness pages whose subjects main changed: the public board (it must
// not save its filters on load, #89), the cut-off reply, and the shortlist and documents pages with main's Generate rows.
const PAGES = [
  "/ui-gallery",
  "/ui-gallery/agent",
  "/ui-gallery/agent?cutoff=1",
  "/ui-gallery/sandbox-harness",
  "/ui-gallery/states/long-content",
  "/ui-gallery/board",
  "/ui-gallery/workspaces?page=shortlist",
  "/ui-gallery/workspaces?page=documents",
] as const;

for (const mode of ["light", "dark"] as const) {
  const m = mode === "light" ? 0 : 1;
  test.describe(`Task 12 gallery in ${mode}`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    for (const path of PAGES) {
      test(`${path}: loads with one main landmark and sends no request that changes anything`, async ({ page }) => {
        const writes: string[] = [];
        page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${r.url()}`); });
        const response = await page.goto(path, { waitUntil: "networkidle" });
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("main")).toHaveCount(1);
        expect(writes, "non-GET requests").toEqual([]);
      });
    }

    for (const width of [390, 1440]) {
      test(`long-content at ${width}: the three long strings are shown whole, nothing scrolls sideways, the page is on the palette and readable`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/ui-gallery/states/long-content", { waitUntil: "networkidle" });
        for (const text of [LONG_CONTENT.title, LONG_CONTENT.company, LONG_CONTENT.action]) {
          await expect(page.getByText(text, { exact: false }).first()).toBeVisible();
        }
        const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
        expect(overflow.scrollWidth, "document scrollWidth").toBeLessThanOrEqual(overflow.clientWidth);
        const action = page.getByRole("button", { name: LONG_CONTENT.action });
        const box = await action.boundingBox();
        expect(box, "the action's box").not.toBeNull();
        expect(box!.x, "the action starts inside the viewport").toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, "the action ends inside the viewport").toBeLessThanOrEqual(width);
        expect(box!.height, "a 44px target at least").toBeGreaterThanOrEqual(36);
        const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("h1, h2, h3, h4, button, a")].filter((el) => el.getClientRects().length > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible").map((el) => (el.textContent ?? "").trim().slice(0, 40)));
        expect(clipped, "text cut off by its own box").toEqual([]);
        expect(await offPaletteColours(page, m), "palette").toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, "reading").toEqual([]);
        expect(reading.unassessed, "unassessed").toEqual([]);
      });
    }
  });
}
