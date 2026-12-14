import type { Page } from "@playwright/test";
import { fitColor } from "../../lib/rolefit/fit";
import { palette } from "../../themes/sunny/palette";

type Browser = Pick<Page, "evaluate">;
type Reading = { failures: string[]; unassessed: string[]; read: number; fields: number; tooltips: number };
type Paint = { allowed: number[][]; scores: { strong: string; textOn: string }[] };

// The score is an integer from 0 to 100. Only the badge's own pair and the arc's stroke
// come from this scale. They are still subject to the ordinary reading check.
const scores = Array.from({ length: 101 }, (_, score) => {
  const { strong, textOn } = fitColor(score);
  return { strong, textOn };
});

/** Every colour the browser paints, including field ink, popup roots, drawn outlines, shadows and gradient stops. */
export async function offPaletteColours(page: Browser, mode: 0 | 1, alsoAllowed: string[] = []): Promise<string[]> {
  const allowed = [...new Set([...Object.values(palette).map((pair) => pair[mode]), ...alsoAllowed].filter((c) => /^#[0-9a-f]{6}$/i.test(c)))].map((c) => {
    const n = Number.parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
  return (await page.evaluate(sweep, { paint: { allowed, scores } })).failures;
}

/**
 * Compare ink against the painted backdrop at 4.5:1 (3:1 for large text). Only assessed
 * readings count. Restricting the elements sampled never cuts off their ancestors' paint.
 */
export function unreadableText(page: Browser, scope = "body"): Promise<Reading> {
  return page.evaluate(sweep, { scope });
}

// Playwright serializes this function into the page or sandbox frame. Both checks must see
// the same text, including controls with no text nodes and the touch date's overlay.
function sweep({ paint, scope = "body" }: { paint?: Paint; scope?: string }): Reading {
  type Rgba = [number, number, number, number];
  const parse = (value: string): Rgba | null => {
    // Next can serialize a neutral black/white shadow in Lab. Preserve its alpha
    // for the same transparent and translucent checks as an rgba() shadow.
    const neutral = value.match(/^lab\((0|100) 0 0 \/ ([\d.]+)\)$/);
    if (neutral) {
      const v = neutral[1] === "0" ? 0 : 255;
      return [v, v, v, Number(neutral[2])];
    }
    const m = value.match(/^(?:rgba?|color\(srgb)\(?\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
    if (!m) return null;
    const scale = value.startsWith("color(") ? 255 : 1;
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
    return [Number(m[1]) * scale, Number(m[2]) * scale, Number(m[3]) * scale, a];
  };
  const failures = new Set<string>();
  const unassessed = new Set<string>();
  let read = 0, fields = 0, tooltips = 0;
  const describe = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      const name = el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.getAttribute("placeholder") ?? el.getAttribute("name") ?? "";
      return `${tag}[${name.trim().replace(/\s+/g, " ").slice(0, 32)}]`;
    }
    const proof = el.closest("[data-proof]")?.getAttribute("data-proof");
    const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
    return `${tag}${proof ? `[${proof}]` : ""}${text ? ` "${text}"` : ""}`;
  };
  const inkOf = (style: CSSStyleDeclaration) => style.webkitTextFillColor || style.color;
  const dateOverlay = ".astryx-date-input input[type=date] + span[aria-hidden=true]";
  const fieldShows = (el: Element, style: CSSStyleDeclaration): "value" | "placeholder" | null => {
    if (el instanceof HTMLSelectElement) return [...el.selectedOptions].some((option) => option.label.trim()) ? "value" : null;
    if (el instanceof HTMLInputElement && ["date", "datetime-local", "month", "week", "time"].includes(el.type)) {
      // NativeDateField hides both the native value and the native date format until
      // editing. Its visible sibling carries the formatted date or "Select a date".
      const overlay = el.nextElementSibling;
      if (overlay?.matches(dateOverlay) && overlay.textContent?.trim() && parse(inkOf(style))?.[3] === 0
        && overlay.getBoundingClientRect().width > 1 && overlay.getBoundingClientRect().height > 1
        && overlay.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
      return "value";
    }
    if (!(el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "password", "number"].includes(el.type)))) return null;
    if (el.value !== "") return "value";
    return el.placeholder.trim() !== "" ? "placeholder" : null;
  };

  // A gradient can itself be inside an image-set(). Ignore quoted URLs and split
  // only at the gradient's own commas, never at commas inside a colour function.
  const stops = (image: string) => {
    const value = image.replace(/"(?:[^"\\]|\\.)*"/g, "");
    const result: string[] = [];
    for (const match of value.matchAll(/[\w-]+-gradient\(/g)) {
      const first = match.index + match[0].length;
      let start = first, depth = 1;
      for (let i = first; depth && i < value.length; i++) {
        if (value[i] === "(") depth++;
        if (value[i] === ")") depth--;
        if (depth && (depth !== 1 || value[i] !== ",")) continue;
        const part = value.slice(start, i).trim();
        const shape = start === first && /^(?:to |at |from |in |circle\b|ellipse\b|(?:closest|farthest)-(?:side|corner)|-?[.\d])/.test(part);
        const hint = /^-?[\d.]+(?:%|px|deg|turn|rad|grad)$/.test(part);
        // Preserve unfamiliar stops so the palette check reports them.
        if (!shape && !hint) result.push(part.match(/^([\w-]+\([^)]*\))(?=\s|$)/)?.[1] ?? part);
        start = i + 1;
      }
    }
    return result;
  };
  const css = document.createElement("span").style;
  const scale = paint?.scores.map(({ strong, textOn }) => {
    css.backgroundColor = strong;
    css.color = textOn;
    return { fill: css.backgroundColor, ink: css.color };
  }) ?? [];

  function checkPalette(el: Element, style: CSSStyleDeclaration, text: CSSStyleDeclaration | null, shows: string | null, allowed: number[][]) {
    const check = (what: string, value: string, tint = false) => {
      const c = parse(value);
      if (c) {
        if (!c[3] || allowed.some((p) => p.every((v, i) => Math.abs(c[i] - v) <= 1.5))) return;
        // Neutral shadow and hover washes in Astryx have no hue.
        if (tint && c[3] < 1 && c[0] === c[1] && c[1] === c[2] && (c[0] === 0 || c[0] === 255)) return;
      }
      failures.add(`${describe(el)}: ${what} ${value}${c ? "" : " (not an rgb colour)"}`);
    };
    const score = el.matches("[data-job-card] .job-card__fit") ? scale[Number(el.textContent)] : undefined;
    const isScore = score && score.fill === style.backgroundColor && score.ink === style.color;
    // SVG glyphs use the shape's fill, checked with the other SVG paint below.
    if (text && !(el instanceof SVGElement)) {
      const ink = inkOf(text);
      const property = ink === text.color ? "color" : "-webkit-text-fill-color";
      if (!isScore || ink !== score.ink) check(shows === "placeholder" ? `::placeholder ${property}` : shows ? `${property} (value)` : property, ink);
    }
    if (el.matches("[popover], dialog")) check("color", style.color);
    if (!isScore) check("background-color", style.backgroundColor, true);
    if (style.backgroundImage !== "none") for (const stop of stops(style.backgroundImage)) check("background-image", stop);
    if (el instanceof SVGElement && el.tagName !== "svg") {
      // An SVG line's default black fill has no interior to paint.
      if (style.fill !== "none" && el.tagName.toLowerCase() !== "line") check("fill", style.fill);
      const arc = el.matches("svg[data-fit-score-ring] > circle[stroke]") && scale.some((score) => score.fill === style.stroke);
      if (style.stroke !== "none" && !arc) check("stroke", style.stroke);
    }
    for (const side of ["top", "right", "bottom", "left"]) {
      if (style.getPropertyValue(`border-${side}-style`) !== "none" && Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0) check(`border-${side}-color`, style.getPropertyValue(`border-${side}-color`));
    }
    if (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) check("outline-color", style.outlineColor);
    if (style.boxShadow !== "none") for (const c of style.boxShadow.match(/[\w-]+\([^)]*\)/g) ?? []) check("box-shadow", c, true);
  }

  // For contrast only, let the browser convert non-sRGB paint (e.g. the fit scale)
  // into the display colour space. This never confers palette membership.
  let pixel: OffscreenCanvasRenderingContext2D | null = null;
  const rgb = (value: string): Rgba | null => {
    const c = parse(value);
    if (c || !CSS.supports("color", value)) return c;
    pixel ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
    if (!pixel) return null;
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = value;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top: Rgba, under: Rgba): Rgba => {
    const a = top[3] + under[3] * (1 - top[3]);
    if (a === 0) return [0, 0, 0, 0];
    const channel = (i: number) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a;
    return [channel(0), channel(1), channel(2), a];
  };
  const lum = (c: Rgba) => {
    const [r, g, b] = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // Astryx's hover/press tint is a single linear gradient, one colour across the
  // whole box. Other images (including partial tiles) have no known uniform fill.
  const evenGradient = (style: CSSStyleDeclaration): Rgba | null => {
    if (!style.backgroundImage.startsWith("linear-gradient(") || style.backgroundSize !== "auto"
      || style.backgroundRepeat !== "repeat" || style.backgroundBlendMode !== "normal"
      || !["border-box", "padding-box"].includes(style.backgroundClip)) return null;
    const colours = stops(style.backgroundImage);
    return colours.length >= 2 && new Set(colours).size === 1 ? parse(colours[0]) : null;
  };
  // Walk a glyph pixel and a neighbouring backdrop pixel outwards together. A group's
  // fill covers images behind it *inside* the group. Only then does the whole group fade.
  const composite = (el: Element, ink: Rgba) => {
    let bg: Rgba = [0, 0, 0, 0];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (bg[3] < 1 && style.backgroundImage !== "none") {
        const tint = evenGradient(style);
        if (!tint) return `a background-image on ${n.tagName.toLowerCase()} (${style.backgroundImage.slice(0, 80)}) lies under it`;
        ink = over(ink, tint);
        bg = over(bg, tint);
      }
      if (bg[3] < 1) {
        const fill = rgb(style.backgroundColor);
        if (!fill) return `unrecognized background ${style.backgroundColor}`;
        ink = over(ink, fill);
        bg = over(bg, fill);
      }
      ink[3] *= Number(style.opacity);
      bg[3] *= Number(style.opacity);
    }
    const canvas: Rgba = [255, 255, 255, 1];
    return { ink: over(ink, canvas), bg: over(bg, canvas) };
  };

  for (const el of document.querySelectorAll(`:is(${scope}), :is(${scope}) *`)) {
    if (["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "OPTION", "TITLE", "HEAD"].includes(el.tagName)) continue;
    if (el.closest("nextjs-portal, [data-nextjs-toast], [data-next-badge-root], #__next-build-watcher")) continue;
    if (el.id === "recharts_measurement_span") continue;
    if (el instanceof SVGElement && (["g", "defs", "clippath", "title", "desc", "lineargradient", "stop", "mask", "pattern"].includes(el.tagName.toLowerCase()) || el.closest("clipPath, defs, mask, pattern"))) continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
    const shows = fieldShows(el, style);
    const hasText = !el.matches("input, textarea, select") && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
    const text = shows === "placeholder" ? getComputedStyle(el, "::placeholder") : shows || hasText ? style : null;
    if (paint) {
      if (!(el instanceof SVGElement) && (!el.getClientRects().length || (el instanceof HTMLElement && el.offsetWidth <= 1 && el.offsetHeight <= 1))) continue;
      checkPalette(el, style, text, shows, paint.allowed);
      continue;
    }
    if (!text || el.closest("[data-astryx-tooltip-description], :disabled, [disabled], [aria-disabled='true'], [inert]")) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1 || !el.checkVisibility({ checkOpacity: true })) continue;
    const tooltip = el.closest(".astryx-tooltip, [role='tooltip']");
    const label = `${describe(el)}${shows ? ` ${shows}` : ""}${tooltip ? "[tooltip]" : ""}`;
    const svgText = el instanceof SVGTextContentElement;
    const inkValue = svgText ? style.fill : inkOf(text);
    const ink = rgb(inkValue);
    if (!ink) { failures.add(`${label}: colour ${inkValue} not read`); continue; }
    if (svgText) ink[3] *= Number(style.fillOpacity);
    if (shows === "placeholder") ink[3] *= Number(text.opacity || 1);
    const result = composite(el, ink);
    if (typeof result === "string") { unassessed.add(`${label}: ${result}`); continue; }
    read++;
    if (shows || el.matches(dateOverlay)) fields++;
    if (tooltip) tooltips++;
    const size = Number.parseFloat(text.fontSize);
    const need = size >= 24 || (size >= 18.66 && Number(text.fontWeight) >= 700) ? 3 : 4.5;
    const [hi, lo] = [lum(result.ink), lum(result.bg)].sort((x, y) => y - x);
    const got = (hi + 0.05) / (lo + 0.05);
    if (got < need) failures.add(`${label}: ${got.toFixed(2)}:1 (needs ${need}) text ${inkValue} on ${result.bg.slice(0, 3).map(Math.round).join(",")}`);
  }
  return { failures: [...failures].sort(), unassessed: [...unassessed].sort(), read, fields, tooltips };
}
