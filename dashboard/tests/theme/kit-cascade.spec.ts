import { expect, test } from "@playwright/test";
import { KIT_CSS } from "../../lib/agent/surfaces/v3/kit";

test("a view's plain element rules win over the kit's focus and disabled defaults", async ({ page }) => {
  // The sandbox inserts the kit first, followed by the view's own stylesheet.
  await page.setContent(`
    <style>${KIT_CSS}</style>
    <style>
      textarea, input { outline: 3px dashed var(--focus-ring); outline-offset: 4px; }
      input { opacity: 0.8; cursor: help; }
    </style>
    <textarea></textarea>
    <input type="range">
    <input type="range" disabled>
  `);
  for (const control of [page.locator("textarea"), page.locator("input:enabled")]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    expect(await control.evaluate(el => el.matches(":focus-visible"))).toBe(true);
    await expect(control).toHaveCSS("outline-style", "dashed");
    await expect(control).toHaveCSS("outline-offset", "4px");
  }
  await expect(page.locator("input:disabled")).toHaveCSS("opacity", "0.8");
  await expect(page.locator("input:disabled")).toHaveCSS("cursor", "help");
});
