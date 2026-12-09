import type { Page } from "@playwright/test";
import { palette } from "../../themes/sunny/palette";

/**
 * The browser side of "no colour outside the palette" (Task 8 fix round 3). `lib/theme/builtStylesheet.test.ts` reads
 * the stylesheets; this reads what the browser paints. It walks every rendered element of the page as it stands (the
 * caller opens menus and popovers first) and reports each computed colour that is not a palette value of the current
 * mode: the text colour of every element that holds text, every fill, every border and outline that is drawn, every
 * box-shadow colour, and the stroke and fill of every svg part. The two stylesheet tests could not see a colour that
 * reaches an element through a variable the theme never sets or through the browser's own default, which is how the
 * neutral badge's greys and a popup layer's black text got through.
 *
 * Allowed without a palette entry, each for a recorded reason:
 * - an svg's grouping and non-drawing elements (g, defs, clipPath and the rect inside it, title, desc), which paint
 *   nothing, and recharts' off-screen text-measuring span (Task 9);
 * - a colour with no alpha at all (transparent: nothing is painted);
 * - a translucent black or white in a box-shadow or as a fill: the drop shadow of a floating layer (Astryx's
 *   `--shadow-*`) and the hover wash of a list row (`--color-tint-hover`), which carry no hue and only darken or lighten
 *   what lies under them (the same leave-alone entries as lib/theme/builtStylesheet.test.ts);
 * - the fit scale's chips (an element, or one inside an element, whose inline style, stroke or fill holds an oklch() colour: lib/rolefit/fit.ts);
 * - a palette colour at any alpha: the hover, press and focus tints are the interaction colour mixed with
 *   transparent, so their rgb is the palette value's.
 * Not sampled: elements drawn at opacity 0 or without a box (the native inputs behind a checkbox, radio and switch,
 * which the native-input spec covers), and the focus and hover states (the caller sets them up when it wants them).
 */
export async function offPaletteColours(page: Page, mode: 0 | 1, alsoAllowed: string[] = []): Promise<string[]> {
  const allowed = [...new Set([...Object.values(palette).map((pair) => pair[mode]), ...alsoAllowed].filter((c) => /^#[0-9a-f]{6}$/i.test(c)))].map((c) => {
    const n = Number.parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
  return page.evaluate((allowed) => {
    const parse = (value: string): [number, number, number, number] | null => {
      const m = value.match(/^(?:rgba?|color\(srgb)\(?\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
      if (!m) return null;
      const scale = value.startsWith("color(") ? 255 : 1;
      const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
      return [Number(m[1]) * scale, Number(m[2]) * scale, Number(m[3]) * scale, a];
    };
    const near = (c: number[], p: number[]) => Math.abs(c[0] - p[0]) <= 1.5 && Math.abs(c[1] - p[1]) <= 1.5 && Math.abs(c[2] - p[2]) <= 1.5;
    const inPalette = (c: number[]) => allowed.some((p) => near(c, p));
    const found = new Set<string>();
    const label = (el: Element) => {
      const proof = el.closest("[data-proof]")?.getAttribute("data-proof");
      const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
      return `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ").find((c) => c.startsWith("astryx-")) : ""}${proof ? `[${proof}]` : ""}${text ? ` "${text}"` : ""}`;
    };
    const check = (el: Element, what: string, value: string, tint = false) => {
      const c = parse(value);
      if (!c) {
        found.add(`${label(el)}: ${what} ${value} (not an rgb colour)`);
        return;
      }
      if (c[3] === 0) return;
      if (inPalette(c)) return;
      if (tint && c[3] < 1 && (c[0] === c[1] && c[1] === c[2]) && (c[0] === 0 || c[0] === 255)) return;
      found.add(`${label(el)}: ${what} ${value}`);
    };
    const colours = (value: string) => value.match(/(?:rgba?|color)\([^)]*\)/g) ?? [];
    for (const el of document.querySelectorAll("body, body *")) {
      if (["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "TITLE", "HEAD"].includes(el.tagName)) continue;
      if (el.closest("nextjs-portal, [data-nextjs-toast], [data-next-badge-root], #__next-build-watcher")) continue;
      // The fit scale (lib/rolefit/fit.ts): a score's chip is painted from an oklch red-yellow-green scale set inline,
      // with its own dark or white ink. It is the one colour the palette does not hold.
      if (el.closest("[style*='oklch('], [stroke*='oklch('], [fill*='oklch(']")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      const html = el as HTMLElement;
      // recharts' own text-measuring span sits 20,000px above the page: never on screen.
      if (el.id === "recharts_measurement_span") continue;
      // An svg's grouping and non-drawing elements (and the rect that is a clip path's shape) paint nothing, and their
      // computed fill is only the black default they pass on: not a colour on the page.
      if (el instanceof SVGElement && (["g", "defs", "clippath", "title", "desc", "lineargradient", "stop", "mask", "pattern"].includes(el.tagName.toLowerCase()) || el.closest("clipPath, defs, mask, pattern"))) continue;
      const isSvgPart = el instanceof SVGElement && el.tagName !== "svg";
      if (!isSvgPart && el.getClientRects().length === 0) continue;
      if (html.offsetWidth <= 1 && html.offsetHeight <= 1 && !(el instanceof SVGElement)) continue;
      // Text: an element with a text node of its own.
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
      // A top-layer root (a popover, a dialog) passes its text colour to whatever it holds, so it is read too.
      if (hasText || el.matches("[popover], dialog")) check(el, "color", style.color);
      // An svg's drawn parts (its root only passes the paint on).
      if (isSvgPart) {
        if (style.fill !== "none") check(el, "fill", style.fill);
        if (style.stroke !== "none") check(el, "stroke", style.stroke);
      }
      check(el, "background-color", style.backgroundColor, true);
      for (const side of ["top", "right", "bottom", "left"] as const) {
        if (style.getPropertyValue(`border-${side}-style`) !== "none" && Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0) check(el, `border-${side}-color`, style.getPropertyValue(`border-${side}-color`));
      }
      if (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) check(el, "outline-color", style.outlineColor);
      if (style.boxShadow !== "none") for (const c of colours(style.boxShadow)) check(el, "box-shadow", c, true);
    }
    return [...found].sort();
  }, allowed);
}

/**
 * The reading sweep (Task 8 fix round 4). The palette sweep above proves a colour is one of the palette's; it cannot
 * see text that is unreadable (a tooltip's ink equal to its fill, 1.00:1, passed it). This one takes every element
 * with text of its own and compares its computed text colour with the nearest opaque background behind it (the
 * element's own fill and its ancestors', composited): 4.5:1, or 3:1 for text of 24px or more, or 18.66px and bold.
 * Left out: disabled controls, the fit scale (set inline in oklch with its own ink), text with no box.
 * Returns the failures, how many text elements it read, and how many of those sit inside a tooltip.
 */
export async function unreadableText(page: Page): Promise<{ failures: string[]; read: number; tooltips: number }> {
  return page.evaluate(() => {
    type Rgba = [number, number, number, number];
    const parse = (value: string): Rgba | null => {
      const m = value.match(/^(?:rgba?|color\(srgb)\(?\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
      if (!m) return null;
      const scale = value.startsWith("color(") ? 255 : 1;
      const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
      return [Number(m[1]) * scale, Number(m[2]) * scale, Number(m[3]) * scale, a];
    };
    const over = (top: Rgba, under: Rgba): Rgba => {
      const a = top[3] + under[3] * (1 - top[3]);
      if (a === 0) return [0, 0, 0, 0];
      return [0, 1, 2].map((i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a).concat(a) as Rgba;
    };
    const lum = (c: Rgba) => {
      const [r, g, b] = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: Rgba, b: Rgba) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const page: Rgba = parse(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
    const backdrop = (el: Element): Rgba => {
      const layers: Rgba[] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
      }
      let out: Rgba = page[3] >= 1 ? page : [255, 255, 255, 1];
      for (const layer of layers.reverse()) out = over(layer, out);
      return out;
    };
    const failures = new Set<string>();
    let read = 0;
    let tooltips = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "OPTION"].includes(el.tagName)) continue;
      if (el.closest("nextjs-portal, [data-nextjs-toast], [data-next-badge-root], #__next-build-watcher")) continue;
      if (el.closest("[style*='oklch('], [data-astryx-tooltip-description]")) continue;
      if (el.closest(":disabled, [disabled], [aria-disabled='true'], [inert]")) continue;
      if (![...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      const ink = parse(style.color);
      if (!ink) { failures.add(`${el.tagName.toLowerCase()}: colour ${style.color} not read`); continue; }
      read++;
      const inTooltip = !!el.closest(".astryx-tooltip, [role='tooltip']");
      if (inTooltip) tooltips++;
      const bg = backdrop(el);
      const text = over(ink, bg);
      const size = Number.parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      const got = ratio(text, bg);
      if (got < need) {
        const label = `${el.tagName.toLowerCase()}${inTooltip ? "[tooltip]" : ""} "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24)}"`;
        failures.add(`${label}: ${got.toFixed(2)}:1 (needs ${need}) text ${style.color} on ${bg.slice(0, 3).map(Math.round).join(",")}`);
      }
    }
    return { failures: [...failures].sort(), read, tooltips };
  });
}
