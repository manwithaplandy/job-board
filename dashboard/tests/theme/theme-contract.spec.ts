import { expect, test, type Page } from "@playwright/test";
import { palette } from "../../themes/sunny/palette";

// The theme contract (Astryx plan Task 1, spec sections 2, 5 and 6): every control on
// /ui-gallery/theme-proof is read for computed styles in light and dark, against the
// palette. No screenshots. The findings it settled are in
// docs/superpowers/plans/2026-12-07-astryx-sunny-side-proof.md.

const PROOF = "/ui-gallery/theme-proof";
const MODES = [
  { scheme: "light", m: 0 },
  { scheme: "dark", m: 1 },
] as const;

/** A palette hex as the rgb() string getComputedStyle returns. */
function rgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/**
 * Every interactive control, by its data-proof name, with the element whose box is the
 * control: `undefined` is the tagged element itself; a selector is matched first as an
 * ancestor of it, then as its descendants (every match is measured); "a >> b" finds the
 * ancestor `a`, then the descendants `b` in it.
 */
const CONTROLS: [proof: string, within: string | undefined][] = [
  ["button-primary", undefined],
  ["button-secondary", undefined],
  ["button-ghost", undefined],
  ["button-destructive", undefined],
  ["icon-button", undefined],
  // A standalone Link is a control. A link inside running text ("link-inline", the
  // Markdown link) is exempt from the 44px minimum and is not measured here.
  ["link", undefined],
  ["text-input", ".astryx-text-input"],
  ["text-area", ".astryx-text-area"],
  ["selector", ".astryx-selector"],
  // A checkbox or switch toggles from its 24px box and its label: the label is the target.
  ["checkbox", ".astryx-checkbox-input >> .astryx-checkbox-label"],
  ["switch", ".astryx-switch-label"],
  ["segmented-control", ".astryx-segmented-control-item"],
  ["tab-list", ".astryx-tab"],
  ["selectable-card", undefined],
  ["token", undefined],
  ["token", "button"],
  ["toast-trigger", undefined],
  ["form-submit", undefined],
];

/** The pill-shaped controls, with the element that carries the shape. */
const PILLS: [proof: string, within: string | undefined][] = [
  ["button-primary", undefined],
  ["icon-button", undefined],
  ["text-input", ".astryx-text-input"],
  ["selector", ".astryx-selector"],
  ["badge", undefined],
  ["token", undefined],
  ["tab-list", ".astryx-tab"],
  ["segmented-control", ".astryx-segmented-control-item"],
];

/** The fields whose focus shows as the control box's border rather than an outline. */
const FIELDS: Record<string, string> = {
  "text-input": ".astryx-text-input",
  "text-area": ".astryx-text-area",
  selector: ".astryx-selector",
};

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" || /hydrat/i.test(message.text())) errors.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function css(page: Page, selector: string, property: string): Promise<string> {
  return page.locator(selector).first().evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);
}

/** The boxes of a control (see CONTROLS). */
async function boxes(page: Page, proof: string, within: string | undefined) {
  return page.locator(`[data-proof="${proof}"]`).first().evaluate((el, sel) => {
    const [up, down] = sel?.split(" >> ") ?? [];
    const targets = !sel ? [el] : down ? [...(el.closest(up)?.querySelectorAll(down) ?? [])] : el.closest(sel) ? [el.closest(sel)!] : [...el.querySelectorAll(sel)];
    return targets.map((t) => {
      const r = t.getBoundingClientRect();
      return { height: r.height, width: r.width, radius: getComputedStyle(t).borderTopLeftRadius };
    });
  }, within);
}

/**
 * Tab from the top of the page until focus lands inside `proof`, then return the colour
 * and offset of the ring the user sees. A native input that Astryx hides (checkbox, switch,
 * selectable card) gets its ring painted on the visible part beside it, so the ring is read
 * from the first of: the focused element, the selectable card around it, the indicator or
 * track next to it, that has a visible outline.
 */
async function ringAfterTab(page: Page, proof: string) {
  await page.locator("body").focus();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate((p) => Boolean(document.activeElement?.closest(`[data-proof="${p}"]`)), proof);
    if (inside) break;
  }
  return page.evaluate((p) => {
    const active = document.activeElement as HTMLElement;
    if (!active.closest(`[data-proof="${p}"]`)) return null;
    const visible = (e: Element | null): e is HTMLElement => {
      if (!e) return false;
      const s = getComputedStyle(e);
      return s.outlineStyle !== "none" && s.opacity !== "0" && e.getBoundingClientRect().width > 2;
    };
    const candidates = [
      active,
      active.closest(".astryx-selectable-card"),
      active.parentElement?.querySelector(".astryx-checkbox-indicator, .astryx-switch") ?? null,
    ];
    const ring = candidates.find(visible);
    if (!ring) return { focusVisible: active.matches(":focus-visible"), color: "none", offset: "0px", width: "0px" };
    const s = getComputedStyle(ring);
    return { focusVisible: active.matches(":focus-visible"), color: s.outlineColor, offset: s.outlineOffset, width: s.outlineWidth };
  }, proof);
}

for (const { scheme, m } of MODES) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test("controls take the palette, the type and the size", async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      await expect(page.locator('[data-proof="button-primary"]')).toBeVisible();

      for (const [proof, within] of CONTROLS) {
        const found = await boxes(page, proof, within);
        expect(found.length, `${proof} renders`).toBeGreaterThan(0);
        for (const box of found) {
          expect(box.height, `${proof} height`).toBeGreaterThanOrEqual(44);
          expect(box.width, `${proof} width`).toBeGreaterThanOrEqual(44);
        }
      }

      const primary = '[data-proof="button-primary"]';
      expect(await css(page, primary, "background-color")).toBe(rgb(palette.main[m]));
      expect(await css(page, primary, "color")).toBe(rgb(palette.onMain[m]));
      // Fully rounded: the corner radius reaches half the height (a pill).
      for (const [proof, within] of PILLS) {
        for (const box of await boxes(page, proof, within)) {
          expect(Number.parseFloat(box.radius), `${proof} radius`).toBeGreaterThanOrEqual(box.height / 2);
        }
      }
      expect(await css(page, '[data-proof="link"]', "color")).toBe(rgb(palette.link[m]));
      expect(await css(page, "body", "font-family")).toContain("Outfit");
      // The app's own element defaults for inputs must not reach into an Astryx field.
      expect(await css(page, '[data-proof="text-input"]', "color")).toBe(rgb(palette.text[m]));

      expect(errors).toEqual([]);
    });

    test("a link in running text keeps the line's height; the selector's options are 44px", async ({ page }) => {
      await page.goto(PROOF);
      // The inline exemption: the rule that raises a standalone Link must not stretch prose.
      const line = Number.parseFloat(await css(page, '[data-proof="inline-text"]', "line-height"));
      for (const inline of ['[data-proof="link-inline"]', '[data-proof="markdown"] a']) {
        const height = (await page.locator(inline).first().boundingBox())!.height;
        expect(height, `${inline} height`).toBeLessThanOrEqual(Math.ceil(line));
      }
      await page.getByRole("combobox", { name: "Seniority" }).click();
      const rows = page.locator(".astryx-selector-option-row");
      await expect(rows.first()).toBeVisible();
      // offsetHeight: the popover scales in from 95%, and a transform is not the row's size.
      // Closed popovers keep their rows in the DOM undisplayed, so only the rendered ones count.
      const heights = (await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight))).filter((h) => h > 0);
      expect(heights, "the open selector's two options").toHaveLength(2);
      for (const height of heights) expect(height, "selector option height").toBeGreaterThanOrEqual(44);
    });

    test("a checkbox and a switch toggle from anywhere in their 44px label", async ({ page }) => {
      await page.goto(PROOF);
      for (const [label, input] of [
        ['.astryx-checkbox-input:has([data-proof="checkbox"]) .astryx-checkbox-label', '[data-proof="checkbox"]'],
        ['[data-proof="switch"] .astryx-switch-label', '[data-proof="switch"] input'],
      ]) {
        const box = (await page.locator(label).boundingBox())!;
        for (const [x, y] of [[box.x + 2, box.y + 2], [box.x + 2, box.y + box.height - 2], [box.x + box.width - 2, box.y + box.height / 2]]) {
          const before = await page.locator(input).isChecked();
          await page.mouse.click(x, y);
          expect(await page.locator(input).isChecked(), `${label} at ${Math.round(x - box.x)},${Math.round(y - box.y)}`).toBe(!before);
        }
      }
    });

    test("selected, checked and progress states use the interaction colour, never the main fill", async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      const focus = rgb(palette.focus[m]);
      expect(await css(page, '[data-proof="selectable-card"]', "border-color")).toBe(focus);
      expect(await css(page, '.astryx-checkbox-input:has([data-proof="checkbox"]) .astryx-checkbox-indicator', "background-color")).toBe(focus);
      expect(await css(page, '[data-proof="switch"] .astryx-switch', "background-color")).toBe(focus);
      expect(await css(page, '[data-proof="tab-list"] .astryx-tab-indicator[data-selected]', "background-color")).toBe(focus);
      expect(await css(page, '[data-proof="progress-bar"] .astryx-progress-bar-fill', "background-color")).toBe(focus);
      expect(errors).toEqual([]);
    });

    test("keyboard focus shows the focus colour, clear of the control", async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      const focus = rgb(palette.focus[m]);
      for (const proof of ["button-primary", "button-secondary", "button-ghost", "icon-button", "link", "segmented-control", "tab-list", "selectable-card", "checkbox", "switch", "token", "toast-trigger", "link-inline", "markdown"]) {
        const ring = await ringAfterTab(page, proof);
        expect(ring, `${proof} takes focus`).not.toBeNull();
        expect(ring!.focusVisible, `${proof} :focus-visible`).toBe(true);
        expect(ring!.color, `${proof} ring colour`).toBe(focus);
        // The ring stands clear of a same-coloured fill.
        expect(Number.parseFloat(ring!.offset), `${proof} ring offset`).toBeGreaterThanOrEqual(2);
        // One ring for every control: the theme's width (2px), not the browser's 1px.
        expect(ring!.width, `${proof} ring width`).toBe("2px");
      }
      for (const [proof, box] of Object.entries(FIELDS)) {
        const ring = await ringAfterTab(page, proof);
        expect(ring?.focusVisible, `${proof} :focus-visible`).toBe(true);
        await expect.poll(() => css(page, `.astryx-field:has([data-proof="${proof}"]) ${box}, ${box}:has([data-proof="${proof}"]), ${box}[data-proof="${proof}"]`, "border-color"), { message: `${proof} focused border` }).toBe(focus);
      }
      expect(errors).toEqual([]);
    });

    test("forms post TextInput and Selector values under their names", async ({ page }) => {
      const errors = watchConsole(page);
      await page.goto(PROOF);
      const form = page.locator('[data-proof="form"]');
      await form.locator('input[name="title"]').fill("x");
      await form.getByRole("combobox", { name: "Level" }).click();
      await page.getByRole("option", { name: "Senior" }).click();
      await form.locator('[data-proof="form-submit"]').click();
      await expect(page.locator('[data-proof="form-output"]')).not.toBeEmpty();
      expect(JSON.parse(await page.locator('[data-proof="form-output"]').innerText())).toEqual({ title: "x", level: "senior" });
      expect(errors).toEqual([]);
    });
  });
}

// The appearance choice is the rolefit-theme cookie, read by the root layout on the server
// (spec section 6). The server's HTML alone (no JavaScript) must paint the same mode the
// hydrated page shows, so there is nothing to flash, and hydration must log nothing.
test.describe("the rolefit-theme cookie picks the mode on the server", () => {
  for (const cookie of ["light", "dark", undefined] as const) {
    for (const os of ["light", "dark"] as const) {
      const expected = cookie ?? os;
      test(`cookie ${cookie ?? "absent"}, OS ${os}: ${expected} at first paint and after hydration`, async ({ browser, baseURL }) => {
        for (const javaScriptEnabled of [false, true]) {
          const context = await browser.newContext({ colorScheme: os, javaScriptEnabled });
          if (cookie) await context.addCookies([{ name: "rolefit-theme", value: cookie, url: baseURL! }]);
          const page = await context.newPage();
          const errors = watchConsole(page);
          await page.goto(PROOF, { waitUntil: javaScriptEnabled ? "networkidle" : "load" });
          const where = javaScriptEnabled ? "hydrated" : "server HTML";
          expect(await page.locator("html").getAttribute("data-theme"), where).toBe(cookie ?? null);
          expect(await css(page, '[data-proof="button-primary"]', "background-color"), where).toBe(rgb(palette.main[expected === "light" ? 0 : 1]));
          expect(errors, where).toEqual([]);
          await context.close();
        }
      });
    }
  }
});
