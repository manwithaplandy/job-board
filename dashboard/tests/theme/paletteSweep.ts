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
 * Also read (Task 8 review follow-up): the stops of every background-image gradient (colours on the page like any
 * fill), and a field's own ink, which has no text node: the value colour of a text-like input, a textarea or a select
 * that shows a value, and the `::placeholder` colour of one that shows its placeholder.
 */
export async function offPaletteColours(page: Pick<Page, "evaluate">, mode: 0 | 1, alsoAllowed: string[] = []): Promise<string[]> {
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
    // Every colour function in a background-image; one that is not rgb (an oklab() a colour-mix resolved to) is
    // reported as such by check(), not skipped.
    const stops = (value: string) => value.replace(/url\([^)]*\)/g, "").match(/(?:rgba?|color|oklab|oklch|lab|lch|hsla?|hwb)\([^)]*\)/g) ?? [];
    const TEXT_TYPES = ["", "text", "search", "email", "url", "tel", "password", "number"];
    const DATE_TYPES = ["date", "datetime-local", "month", "week", "time"];
    /** What a field shows as text: its value, its placeholder, or nothing (not a text field, or empty with no placeholder). */
    const fieldShows = (el: Element): "value" | "placeholder" | null => {
      if (el instanceof HTMLSelectElement) return el.selectedIndex >= 0 && (el.options[el.selectedIndex]?.text ?? "").trim() !== "" ? "value" : null;
      let field: HTMLInputElement | HTMLTextAreaElement;
      if (el instanceof HTMLTextAreaElement) field = el;
      else if (el instanceof HTMLInputElement && (TEXT_TYPES.includes(el.type) || DATE_TYPES.includes(el.type))) field = el;
      else return null;
      if (field.value !== "" || (field instanceof HTMLInputElement && DATE_TYPES.includes(field.type))) return "value";
      return field.placeholder.trim() !== "" ? "placeholder" : null;
    };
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
      // A field's ink: its value, or its placeholder when it shows one (neither is a text node).
      const shows = fieldShows(el);
      if (shows === "value") check(el, "color (value)", style.color);
      if (shows === "placeholder") check(el, "::placeholder color", getComputedStyle(el, "::placeholder").color);
      // A gradient's stops are painted colours.
      if (style.backgroundImage !== "none") for (const c of stops(style.backgroundImage)) check(el, "background-image", c);
      // An svg's drawn parts (its root only passes the paint on).
      if (isSvgPart) {
        // A line has no interior, so its fill (the black default the kit's axis and grid lines pass on) paints nothing.
        if (style.fill !== "none" && el.tagName.toLowerCase() !== "line") check(el, "fill", style.fill);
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
 * Text the reading sweep cannot judge, looked at by hand: a background-image (a gradient or an image) lies between the
 * text and its opaque backdrop, so the colour behind the glyphs is not one fill. Each entry is a selector the text
 * element matches (or lies inside) and why it is fine. Anything else over an image is returned as `unassessed`, which
 * every caller asserts is empty.
 */
export const UNASSESSED_ALLOWED: { selector: string; reason: string }[] = [];

/**
 * Text held to a lower bar by a ruling. Each entry is a selector the text element matches (or lies inside), the
 * ratio it must still reach (`floor`), the lowest ratio seen, and the ruling. Nothing else is let through, and
 * nothing is let through below its floor.
 */
export const READING_ALLOWED: { selector: string; floor: number; reason: string }[] = [
  {
    // A lower bar, not a waiver: initials under 3:1 (the wrong token, ink equal to the fill) still fail.
    floor: 3,
    // Board cards and the role detail's header. 3.21:1 (logo6) to 4.24:1 (logo12) seen; lib/theme/contrast.test.ts
    // holds every disc at 3:1 or better.
    // Task 10: the agent's trade-off matrix draws the same monogram (.native-logo), 3.95:1 and 4.24:1 seen.
    selector: ".job-card__logo, .job-detail__logo, .native-logo",
    reason: "A company badge's initials: white (logoInk) on the company's logo colour, bold, decorative (the card and the header name the company), unchanged from the old tiles. Accepted at 3:1 by the controller (Task 8 review follow-up).",
  },
];

/**
 * The reading sweep (Task 8 fix round 4). The palette sweep above proves a colour is one of the palette's; it cannot
 * see text that is unreadable (a tooltip's ink equal to its fill, 1.00:1, passed it). This one takes every element
 * with text of its own and compares its computed text colour with the nearest opaque background behind it (the
 * element's own fill and its ancestors', composited): 4.5:1, or 3:1 for text of 24px or more, or 18.66px and bold.
 * Task 8 review follow-up:
 * - A field's text is read too, though it has no text node: a text-like input, a textarea or a select that shows a
 *   value is judged by its `color`; one that shows its placeholder by its `::placeholder` colour (people read it too,
 *   so the same bar).
 * - Opacity below 1 on the element or an ancestor (a faded group) is folded in: the ink's alpha and the alpha of each
 *   fill inside the faded group are multiplied by the group's opacity (the product of the opacities above them).
 * - Text with a background-image (other than `none`) anywhere between it and its opaque backdrop cannot be judged from
 *   fills: it is returned in `unassessed` (unless UNASSESSED_ALLOWED names it), never scored as if the image were not
 *   there. The one image that is judged is a single linear gradient whose stops are all one colour (how Astryx paints
 *   a control's hover and press tint over its fill) at the default size and repeat: it paints that colour evenly over
 *   the whole box, so it is composited as a fill.
 * Left out: disabled controls, the fit scale (set inline in oklch with its own ink), text with no box, and text that an
 * ancestor at opacity 0 hides entirely. The entries of READING_ALLOWED are held to their own floor.
 * Returns the failures, the text it could not judge, how many text elements it read (fields among them), and how many
 * of those sit inside a tooltip.
 */
export async function unreadableText(page: Pick<Page, "evaluate">): Promise<{ failures: string[]; unassessed: string[]; read: number; fields: number; tooltips: number }> {
  return page.evaluate(({ unassessedAllowed, readingAllowed }) => {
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
    const base: Rgba = parse(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
    const pageBase: Rgba = base[3] >= 1 ? base : [255, 255, 255, 1];
    const matchesAny = (el: Element, list: { selector: string }[]) => list.some((entry) => el.closest(entry.selector));
    /** The lowest floor a ruling gives this element, or null when none names it. */
    const ruledFloor = (el: Element): number | null => {
      const floors = readingAllowed.filter((entry) => el.closest(entry.selector)).map((entry) => entry.floor);
      return floors.length > 0 ? Math.min(...floors) : null;
    };
    /** The product of the opacities of the element and its ancestors: how strongly it reaches the screen. */
    const reach = (el: Element) => {
      let product = 1;
      for (let n: Element | null = el; n; n = n.parentElement) product *= Number(getComputedStyle(n).opacity);
      return product;
    };
    /**
     * The backdrop behind an element's text: its own fill and its ancestors', each at its alpha times its reach,
     * composited up to the first that covers fully (or the page). `image` names the first element on that path with a
     * background-image, whose colours are not known: the text is then not assessed.
     */
    const COLOUR = /(?:rgba?|color)\([^)]*\)/g;
    /**
     * A background-image that is one linear gradient whose stops are all the same colour paints that colour evenly:
     * a fill, which is how Astryx lays its hover and press tint over a control's own fill. Its colour, or null for any
     * other image (stops that differ, a url(), several layers), which cannot be judged.
     */
    const evenGradient = (value: string): Rgba | null => {
      const m = value.match(/^linear-gradient\((.*)\)$/);
      if (!m) return null;
      const stops = m[1].match(COLOUR) ?? [];
      const parts = m[1].replace(COLOUR, "C").split(",").map((part) => part.trim());
      const shapeOnly = parts.every((part, i) => /^C(\s+-?[\d.]+(%|px))*$/.test(part) || (i === 0 && /^(to [a-z ]+|-?[\d.]+(deg|turn|rad|grad))$/.test(part)));
      const [first] = stops;
      if (!shapeOnly || first === undefined || new Set(stops).size !== 1) return null;
      return parse(first);
    };
    const backdrop = (el: Element): { bg: Rgba; image: Element | null } => {
      const layers: Rgba[] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const style = getComputedStyle(n);
        // The image lies above the element's own fill.
        const fills: Rgba[] = [];
        if (style.backgroundImage !== "none") {
          // Even, and laid over the whole box: default size and repeat, painted normally, not clipped to the text. A
          // one-colour gradient that covers only part of the box (a 1px tile, no-repeat) is no backdrop for the text.
          const covers = style.backgroundSize === "auto" && style.backgroundRepeat === "repeat" && style.backgroundBlendMode === "normal" && ["border-box", "padding-box"].includes(style.backgroundClip);
          const even = covers ? evenGradient(style.backgroundImage) : null;
          if (!even) return { bg: pageBase, image: n };
          fills.push(even);
        }
        const c = parse(style.backgroundColor);
        if (c) fills.push(c);
        let covered = false;
        for (const fill of fills) {
          const layer: Rgba = [fill[0], fill[1], fill[2], fill[3] * reach(n)];
          if (layer[3] > 0) layers.push(layer);
          if (layer[3] >= 1) { covered = true; break; }
        }
        if (covered) break;
      }
      let out: Rgba = pageBase;
      for (const layer of layers.reverse()) out = over(layer, out);
      return { bg: out, image: null };
    };
    const TEXT_TYPES = ["", "text", "search", "email", "url", "tel", "password", "number"];
    const DATE_TYPES = ["date", "datetime-local", "month", "week", "time"];
    /** What a field shows as text: its value, its placeholder, or nothing (not a text field, or empty with no placeholder). */
    const fieldShows = (el: Element): "value" | "placeholder" | null => {
      if (el instanceof HTMLSelectElement) return el.selectedIndex >= 0 && (el.options[el.selectedIndex]?.text ?? "").trim() !== "" ? "value" : null;
      let field: HTMLInputElement | HTMLTextAreaElement;
      if (el instanceof HTMLTextAreaElement) field = el;
      else if (el instanceof HTMLInputElement && (TEXT_TYPES.includes(el.type) || DATE_TYPES.includes(el.type))) field = el;
      else return null;
      if (field.value !== "" || (field instanceof HTMLInputElement && DATE_TYPES.includes(field.type))) return "value";
      return field.placeholder.trim() !== "" ? "placeholder" : null;
    };
    const describe = (el: Element) => {
      const tag = el.tagName.toLowerCase();
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        const name = el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.getAttribute("placeholder") ?? el.getAttribute("name") ?? "";
        return `${tag}[${name.trim().replace(/\s+/g, " ").slice(0, 32)}]`;
      }
      return `${tag} "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24)}"`;
    };
    const failures = new Set<string>();
    const unassessed = new Set<string>();
    let read = 0;
    let fields = 0;
    let tooltips = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "OPTION"].includes(el.tagName)) continue;
      if (el.closest("nextjs-portal, [data-nextjs-toast], [data-next-badge-root], #__next-build-watcher")) continue;
      if (el.closest("[style*='oklch('], [data-astryx-tooltip-description]")) continue;
      if (el.closest(":disabled, [disabled], [aria-disabled='true'], [inert]")) continue;
      // What the element shows as text, and in which ink: a field's value or placeholder, or a text node of its own.
      const style = getComputedStyle(el);
      let inkValue: string;
      let what = "";
      const shows = fieldShows(el);
      if (shows === "value") { inkValue = style.color; what = " value"; }
      else if (shows === "placeholder") { inkValue = getComputedStyle(el, "::placeholder").color; what = " placeholder"; }
      else if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) continue;
      else if ([...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "")) inkValue = style.color;
      else continue;
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      // Not painted at all: an ancestor at opacity 0 (a card's Reject, shown on hover) hides it as surely as its own.
      if (reach(el) === 0) continue;
      const ink = parse(inkValue);
      if (!ink) { failures.add(`${el.tagName.toLowerCase()}${what}: colour ${inkValue} not read`); continue; }
      read++;
      if (shows) fields++;
      const inTooltip = !!el.closest(".astryx-tooltip, [role='tooltip']");
      if (inTooltip) tooltips++;
      const label = `${describe(el)}${what}${inTooltip ? "[tooltip]" : ""}`;
      const { bg, image } = backdrop(el);
      if (image) {
        if (!matchesAny(el, unassessedAllowed)) unassessed.add(`${label}: a background-image on ${image.tagName.toLowerCase()} (${getComputedStyle(image).backgroundImage.slice(0, 80)}) lies under it`);
        continue;
      }
      // A placeholder can be faded on its own (`::placeholder { opacity }`), on top of its field's reach.
      const own = shows === "placeholder" ? Number(getComputedStyle(el, "::placeholder").opacity || 1) : 1;
      const text = over([ink[0], ink[1], ink[2], ink[3] * reach(el) * own], bg);
      const size = Number.parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const need = Math.min(large ? 3 : 4.5, ruledFloor(el) ?? Number.POSITIVE_INFINITY);
      const got = ratio(text, bg);
      if (got < need) {
        failures.add(`${label}: ${got.toFixed(2)}:1 (needs ${need}) text ${inkValue}${reach(el) < 1 ? ` at opacity ${reach(el).toFixed(2)}` : ""} on ${bg.slice(0, 3).map(Math.round).join(",")}`);
      }
    }
    return { failures: [...failures].sort(), unassessed: [...unassessed].sort(), read, fields, tooltips };
  }, { unassessedAllowed: UNASSESSED_ALLOWED, readingAllowed: READING_ALLOWED });
}
