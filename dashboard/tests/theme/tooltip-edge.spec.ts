import { expect, test, type Locator, type Page } from "@playwright/test";
import { palette } from "../../themes/sunny/palette";
import { contrast } from "../../lib/theme/contrast";

// Task 10 fix round 2 (B5): a tooltip reads in both modes, and in dark mode, where its fill is close to the page beside
// it (1.2 to 1.4:1), it has a visible edge from the palette: 3:1 at least against its own fill or the page behind it.
// Light mode is unchanged (no edge: its dark fill already stands off the light page). Checked on the theme proof page
// and on the secondary harness's info tip.

const hex = (rgbString: string): string => {
  const m = rgbString.match(/\d+(\.\d+)?/g);
  if (!m) throw new Error(`not a colour: ${rgbString}`);
  return `#${m.slice(0, 3).map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("")}`;
};

type Look = { ink: string; fill: string; edge: string | null; page: string };

/** The open tooltip's ink and fill, the colour of its edge (a ring or a border, if any) and the page colour behind it. */
async function lookAt(tooltip: Locator): Promise<Look> {
  return tooltip.evaluate((el) => {
    // The painted box: the tooltip element or its first child with a fill.
    const painted = [el, ...el.querySelectorAll<HTMLElement>("*")].find((n) => getComputedStyle(n).backgroundColor !== "rgba(0, 0, 0, 0)") ?? el;
    const s = getComputedStyle(painted);
    // A 1px ring drawn as a box-shadow ("rgb(…) 0px 0px 0px 1px"), or else a border.
    const ring = s.boxShadow.match(/(rgba?\([^)]*\))\s+0px\s+0px\s+0px\s+1px/);
    const border = Number.parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none" ? s.borderTopColor : null;
    const edge = ring ? ring[1] : border;
    return { ink: s.color, fill: s.backgroundColor, edge, page: getComputedStyle(document.body).backgroundColor };
  });
}

function check(look: Look, mode: "light" | "dark", where: string) {
  expect(contrast(hex(look.ink), hex(look.fill)), `${where}: the text on the fill`).toBeGreaterThanOrEqual(4.5);
  if (mode === "light") {
    expect(look.edge, `${where}: light mode keeps no edge`).toBeNull();
    return;
  }
  expect(look.edge, `${where}: dark mode has an edge`).not.toBeNull();
  const edge = hex(look.edge!);
  expect(Object.values(palette).some((pair) => Array.isArray(pair) && pair.some((c) => typeof c === "string" && c.toLowerCase() === edge)), `${where}: the edge ${edge} is a palette colour`).toBe(true);
  const against = Math.max(contrast(edge, hex(look.fill)), contrast(edge, hex(look.page)));
  expect(against, `${where}: the edge ${edge} against the fill ${hex(look.fill)} or the page ${hex(look.page)}`).toBeGreaterThanOrEqual(3);
}

const setMode = async (page: Page, mode: "light" | "dark") => {
  await page.context().clearCookies();
  await page.context().addCookies([{ name: "rolefit-theme", value: mode, url: test.info().project.use.baseURL! }]);
  await page.emulateMedia({ colorScheme: mode });
};

for (const mode of ["light", "dark"] as const) {
  test.describe(`B5: ${mode} mode`, () => {
    test("the theme proof's tooltip reads, and has an edge in dark mode only", async ({ page }) => {
      await setMode(page, mode);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/ui-gallery/theme-proof");
      // Static HTML has System selected. A hover before React applies the cookie is never replayed.
      const theme = page.getByRole("radiogroup", { name: "Theme" });
      await expect(theme.getByRole("radio", { name: mode === "light" ? "Light" : "Dark" })).toBeChecked();
      await page.locator('[data-proof="tooltip-trigger"]').hover();
      const tooltip = page.getByRole("tooltip");
      await expect(tooltip).toBeVisible();
      await page.waitForTimeout(300);
      check(await lookAt(tooltip), mode, "theme proof");
    });

    test("the secondary harness's info tip reads, and has an edge in dark mode only", async ({ page }) => {
      await setMode(page, mode);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/ui-gallery/secondary?view=analytics", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /^Discovery jobs\./ }).first().click();
      const tooltip = page.getByRole("tooltip");
      await expect(tooltip).toBeVisible();
      await page.waitForTimeout(300);
      check(await lookAt(tooltip), mode, "secondary info tip");
    });
  });
}

// Fix round 3 (A6): a box-shadow is not drawn in forced colours, so the dark tooltip keeps its edge there as a 1px
// outline in a system colour (CanvasText). Fix round 4 (B3): in light mode too, where the system canvas replaces the
// fill and the tooltip had no edge at all.
test.describe("A6 / B3: forced colours, dark and light", () => {
  for (const mode of ["dark", "light"] as const)
  for (const [where, url, open] of [
    ["theme proof", "/ui-gallery/theme-proof", (page: Page) => page.locator('[data-proof="tooltip-trigger"]').hover()],
    ["secondary info tip", "/ui-gallery/secondary?view=analytics", (page: Page) => page.getByRole("button", { name: /^Discovery jobs\./ }).first().click()],
  ] as const) {
    test(`${mode}: the ${where}'s tooltip keeps a 1px edge`, async ({ page }) => {
      await setMode(page, mode);
      await page.emulateMedia({ colorScheme: mode, forcedColors: "active" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(url, { waitUntil: "networkidle" });
      await open(page);
      const tooltip = page.getByRole("tooltip");
      await expect(tooltip).toBeVisible();
      await page.waitForTimeout(300);
      const edge = await tooltip.evaluate((el) => {
        const box = el.closest(".astryx-tooltip") ?? el.querySelector(".astryx-tooltip") ?? el;
        const s = getComputedStyle(box);
        return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, forced: matchMedia("(forced-colors: active)").matches };
      });
      expect(edge.forced, "forced colours are on").toBe(true);
      expect({ style: edge.style, width: edge.width }, `${mode}, ${where}: the outline in forced colours`).toEqual({ style: "solid", width: "1px" });
    });
  }
});
