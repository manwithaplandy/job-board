import { expect, type Page } from "@playwright/test";

// The gallery emits HTML before its controls hydrate. A cold Next.js dev
// server may still be attaching listeners after the last network response.
// Wait for the fixture's mounted provider before clicking or hiding carets.
export async function openVisualRoute(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: "networkidle" });
  await waitForVisualPage(page);
  return response;
}

export async function waitForVisualPage(page: Page) {
  const { pathname } = new URL(page.url());
  if (pathname.startsWith("/ui-gallery/states/") || pathname === "/ui-gallery/agent") {
    await expect(page.getByTestId("agent-harness-host")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  } else if (pathname === "/ui-gallery" || pathname === "/ui-gallery/theme-proof") {
    // The head script sets the page colours before React runs. The toggle stays
    // on System until hydration applies the visual suite's Light or Dark cookie.
    const theme = page.getByRole("radiogroup", { name: "Theme", exact: true });
    await expect(theme.getByRole("radio", { checked: true })).toHaveText(/^(Light|Dark)$/, { timeout: 15_000 });
  }
  await page.evaluate(async () => { await document.fonts.ready; });
}

// The runtime contracts every screenshot spec checks against the full, unmodified page
// before it takes a screenshot: no document overflow, no browser-default controls, every
// interactive target at least 44px in both dimensions, and SVGs only from the internal
// icon set or a data-viz wrapper. Shared by ui-cohesion.spec.ts and
// agent-page-widths.spec.ts (a module, not a spec, so its checks run once per caller).
export async function assertRuntimeContracts(page: Page) {
  const runtime = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const visible = (element: Element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
    };
    const defaultControls = [...document.querySelectorAll("button,input:not([type=hidden]),select,textarea")]
      .filter(visible)
      .filter((element) => {
        const style = getComputedStyle(element);
        return style.fontFamily === "serif" || style.backgroundColor === "rgb(239, 239, 239)" || (element.tagName === "SELECT" && style.appearance === "auto");
      }).map((element) => element.outerHTML.slice(0, 180));
    // Astryx draws the field around its native input. Only the inputs delegate
    // their hit area. A clear button or other control inside still has to fit.
    const targetFor = (element: Element) => {
      if (!(element instanceof HTMLInputElement)) return element;
      if (element.type === "file") return element.closest(".astryx-file-input") ?? element.labels?.[0] ?? element;
      if (element.type === "checkbox" || element.type === "radio") {
        return element.closest(".astryx-selectable-card") ?? element.closest("label") ?? element;
      }
      return element.closest(".astryx-text-input") ?? element;
    };
    const targetSize = (element: Element) => {
      const rect = targetFor(element).getBoundingClientRect();
      // Astryx's 20px thumb has its own, larger, pointer-active hit area.
      // The theme suite also presses the edges of this area on real sliders.
      if (element.matches(".astryx-slider-thumb[role=slider]")) {
        const hit = getComputedStyle(element, "::before");
        if (hit.content !== "none" && hit.position === "absolute" && hit.display !== "none" &&
            hit.visibility === "visible" && hit.pointerEvents !== "none") {
          const width = parseFloat(hit.width), height = parseFloat(hit.height);
          if (width >= rect.width && height >= rect.height) return { width, height };
        }
      }
      return { width: rect.width, height: rect.height };
    };
    const undersized = [...document.querySelectorAll([
      "button", "a[href]", "input:not([type=hidden])", "select", "textarea", "summary",
      "[role=button]", "[role=menuitem]", "[role=menuitemradio]", "[role=menuitemcheckbox]",
      "[role=tab]", "[role=radio]", "[role=checkbox]", "[role=switch]",
      "[role=link]", "[role=slider]", "[role=option]", "[role=combobox]",
    ].join(","))]
      .filter(visible)
      // Only links in running copy keep the height of the surrounding line.
      .filter((element) => !(element.matches("a:not([role])") && element.closest(
        'a[data-reading], [data-reading] p, [data-consent], .astryx-markdown-paragraph',
      )))
      // The shell reveals its visually hidden skip link on keyboard focus.
      .filter((element) => !(element.matches('a[data-testid="skip-to-content"]:not(:focus)') && getComputedStyle(element).clipPath === "inset(50%)"))
      .map((element) => ({ element, ...targetSize(element) }))
      .filter(({ width, height }) => width < 44 || height < 44)
      .map(({ element, width, height }) => ({
        tag: element.tagName,
        className: element.getAttribute("class"),
        label: element.getAttribute("aria-label") ?? ((element as HTMLInputElement).labels?.[0]?.textContent ?? element.textContent)?.trim().slice(0, 50),
        width, height,
      }));
    const rawSvgs = [...document.querySelectorAll("svg")].filter((element) =>
      !element.matches("svg[data-fit-score-ring], .astryx-checkbox-indicator > svg.astryx-checkbox-indicator-check") &&
      !element.closest('.astryx-icon, .astryx-spinner, [data-ui-visual="data-viz"]'));
    return {
      viewport,
      scrollWidth: document.documentElement.scrollWidth,
      defaultControls,
      undersized,
      rawSvgCount: rawSvgs.length,
      shellCount: document.querySelectorAll('[data-testid="app-shell"],[data-board-shell]').length,
    };
  });
  expect(runtime.scrollWidth, `document overflow: ${JSON.stringify(runtime)}`).toBeLessThanOrEqual(runtime.viewport);
  expect(runtime.defaultControls, "browser-default controls").toEqual([]);
  expect(runtime.undersized, "interactive targets under 44px").toEqual([]);
  expect(runtime.rawSvgCount, "SVGs outside the internal icon/data-viz exceptions").toBe(0);
  return runtime;
}
