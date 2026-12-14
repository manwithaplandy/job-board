import { expect, test } from "@playwright/test";
import { assertRuntimeContracts } from "../visual/runtime-contracts";

// Keep the visual gate executable even on hosts that cannot compare the Linux baselines.
test("the runtime gate measures the Astryx controls that receive the click", async ({ page }) => {
  await page.setContent(`
    <style>
      .hit, label { display: block; width: 60px; height: 44px }
      input { width: 1px; height: 1px; padding: 0; border: 0 }
      svg { width: 16px; height: 16px }
      .astryx-slider-thumb { display: block; position: relative; width: 20px; height: 20px }
      .astryx-slider-thumb::before { content: ""; position: absolute; inset: -12px }
    </style>
    <div class="astryx-text-input hit"><input aria-label="Name"></div>
    <div class="astryx-file-input hit"><input type="file"></div>
    <input id="upload" type="file"><label for="upload">Attach</label>
    <div class="astryx-selectable-card hit"><input type="checkbox"></div>
    <span class="astryx-slider-thumb" role="slider"></span>
    <span class="hit" role="option">Sort</span>
    <label><input type="radio">Select</label>
    <a href="#main" data-testid="skip-to-content" style="position:absolute;clip-path:inset(50%);width:1px;height:1px">Skip</a>
    <article data-reading><p><a href="/terms">Terms</a></p></article>
    <p data-consent>Accept <a href="/privacy">privacy terms</a>.</p>
    <div class="astryx-markdown-paragraph"><a href="/about">About</a></div>
    <span class="astryx-icon"><svg></svg></span>
    <span class="astryx-spinner"><svg></svg></span>
    <span class="astryx-checkbox-indicator"><svg class="astryx-checkbox-indicator-check"></svg></span>
    <svg data-fit-score-ring></svg>
    <div data-ui-visual="data-viz"><svg></svg></div>
  `);
  await assertRuntimeContracts(page);
});

for (const [name, control] of [
  ["link inside an arbitrary paragraph", '<p><a href="/">Go</a></p>'],
  ["navigation link inside a list", '<li><a href="/">Go</a></li>'],
  ["link inside a generic Text", '<span class="astryx-text"><a href="/">Go</a></span>'],
  ["action within legal copy", '<article data-reading><p><a role="button" href="/">Go</a></p></article>'],
  ["button within an input", '<div class="astryx-text-input"><button>Go</button></div>'],
  ["file input with a small label", '<input id="file" type="file"><label for="file">Go</label>'],
  ["standalone checkbox", '<input type="checkbox">'],
  ["switch", '<span role="switch">Go</span>'],
  ["listbox option", '<span role="option">Go</span>'],
  ["non-native combobox", '<span role="combobox" tabindex="0">Go</span>'],
  ["non-native link", '<span role="link" tabindex="0">Go</span>'],
  ["slider thumb", '<span class="astryx-slider-thumb" role="slider">Go</span>'],
  ["slider with a decorative pseudo-element", '<style>.astryx-slider-thumb::before { content: ""; position: absolute; inset: -20px; pointer-events: none }</style><span class="astryx-slider-thumb" role="slider">Go</span>'],
  ["visible skip link", '<a data-testid="skip-to-content" href="/">Go</a>'],
]) {
  test(`the runtime gate catches an undersized ${name}`, async ({ page }) => {
    await page.setContent(`<style>button,input { background: white; font: inherit } .astryx-text-input { height: 44px }</style>${control}`);
    await expect(assertRuntimeContracts(page)).rejects.toThrow(/interactive targets under 44px/);
  });
}

test("the runtime gate rejects an arbitrary SVG alongside a real icon", async ({ page }) => {
  await page.setContent('<span class="astryx-icon"><svg></svg></span><svg></svg>');
  await expect(assertRuntimeContracts(page)).rejects.toThrow(/SVGs outside/);
});

test("the Companies action has its own target and the explanation keeps inline links", { tag: "@size" }, async ({ page }) => {
  await page.goto("/ui-gallery/workspaces?page=companies&empty=1", { waitUntil: "networkidle" });
  const edit = page.getByRole("link", { name: "Edit preferences" });
  await expect(edit).toHaveAttribute("href", "/profile");
  expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const inline = page.getByRole("link", { name: "company preferences", exact: true });
  await expect(inline).toHaveCSS("text-decoration-line", "underline");
  await assertRuntimeContracts(page);
});

test("a list item alone never reduces a standalone link to text height", { tag: "@size" }, async ({ page }) => {
  await page.goto("/ui-gallery/theme-proof", { waitUntil: "networkidle" });
  const link = page.locator('[data-proof="link-short"]');
  await link.evaluate((element) => {
    const item = document.createElement("li");
    const list = document.createElement("ul");
    item.appendChild(element.cloneNode(true));
    list.appendChild(item);
    document.body.appendChild(list);
  });
  const copy = page.locator('body > ul > li > [data-proof="link-short"]');
  expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
