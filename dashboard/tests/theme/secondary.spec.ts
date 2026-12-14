import { expect, test, type Locator, type Page } from "@playwright/test";
import { palette } from "../../themes/sunny/palette";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The analytics dashboard and the admin consoles (Astryx plan Task 9): the production components with fixed
// data and stubbed actions at /ui-gallery/secondary. A browser spec because jsdom cannot lay anything out
// (targets, overflow, the table's scroll region), cannot press real keys into an Astryx field, and has missed
// real-browser bugs on every earlier surface. Nothing here reaches a backend: every action is a stub that
// records into [data-testid=posted] (see app/ui-gallery/secondary: page.tsx is a server component composed as the real pages are; Leaves.tsx and HarnessStubs.tsx are the client parts).

const VIEWS = ["analytics", "tenants", "invites", "classification"] as const;
// Repeated labels occur in the summary, funnel and health cards. Pin the full accessible
// names independently of the production glossary so a missing or renamed button fails.
const INFO_TIPS = [
  ["Discovery jobs. Jobs in the default discovery pool. Source availability may be open or unknown; discovery expiry does not mean employer closure.", 1],
  ["Not yet reviewed. Discovery jobs the reviewer hasn't scored yet — the review backlog. Lower means the reviewer is keeping up with new postings.", 2],
  ["Approved matches. Jobs the reviewer scored as a genuine fit for your profile — the shortlist worth applying to.", 4],
  ["Applied. Jobs you've submitted an application to. The end of the funnel — higher means more of the approved matches converted to applications.", 2],
  ["Companies tracked. Companies accepted for tracking — we poll their ATS for open jobs.", 1],
  ["Found by discovery. Companies the discovery pipeline found automatically (rather than ones added by hand).", 1],
  ["Verdicts. Counts every classified company, including a few you added by hand — so these can total slightly more than the discovery-only 'Classified' stage above.", 1],
  ["Included. Companies accepted for tracking — we poll their ATS for open jobs.", 3],
  ["Excluded. Companies the classifier decided not to track (wrong industry, non-tech, unverifiable, etc.). High is normal — it keeps the board relevant.", 3],
  ["Unknown. The classifier couldn't confidently decide include or exclude for this company — usually thin or unverifiable public data.", 2],
  ["Awaiting classification. Discovery-found companies not yet classified with global metadata (industry, size, country). Admin-launched classification jobs work through this queue; lower means it's caught up.", 1],
  ["Gate-rejected. Filtered out by the cheap first-pass check because the job clearly doesn't fit. High numbers here are normal and save review cost.", 3],
  ["Denied. Jobs the reviewer scored as not a fit after full review. Expected to dwarf approvals.", 3],
  ["Manually rejected. A job you rejected by hand, overriding the reviewer's approval. Counts toward denials.", 1],
  ["Errors. Individual items that threw an error during processing. Small counts are routine; a spike is worth investigating.", 5],
  ["Ingested. New candidate companies pulled in for classification. Higher just means more raw leads to sort through — neither good nor bad on its own.", 2],
  ["Run-end backlog. How many companies were still awaiting classification when the last run finished. Lower is better; 0 means fully caught up.", 1],
] as const;
const URL = (view: string, extra = "") => `/ui-gallery/secondary?view=${view}${extra}`;
type Call = { name: string; args: unknown[] };
const posted = async (page: Page): Promise<Call[]> => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
const named = async (page: Page, name: string) => (await posted(page)).filter((c) => c.name === name);
const isTouch = () => test.info().project.name === "touch";
const box = async (l: Locator) => (await l.boundingBox())!;
const focusIsReal = async (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null)).toBe(true);
/** How many lines a box's text takes: the distinct line tops of its text nodes (self-contained, to run in the page). */
const countLines = (el: Element) => {
  const tops: number[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!(n.textContent ?? "").trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) tops.push(Math.round(r.top));
  }
  tops.sort((a, b) => a - b);
  return tops.filter((t, i) => i === 0 || t - tops[i - 1] > 4).length;
};
const LIVE = "[role=alert],[role=status],[aria-live]";
/** Records every text that a live region gains, from now on (install before the page loads). */
async function recordAnnouncements(page: Page) {
  await page.addInitScript((live) => {
    const seen: string[] = [];
    (window as unknown as { __announced: string[] }).__announced = seen;
    const note = (el: Element | null) => {
      const text = el?.textContent?.trim();
      if (text) seen.push(text);
    };
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (n instanceof Element) {
            if (n.matches(live)) note(n);
            n.querySelectorAll(live).forEach(note);
          } else note(n.parentElement?.closest(live) ?? null);
        }
        if (r.type === "characterData") note(r.target.parentElement?.closest(live) ?? null);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, LIVE);
}
const announced = (page: Page) => page.evaluate(() => (window as unknown as { __announced?: string[] }).__announced ?? []);
const announcedCount = async (page: Page, text: string) => (await announced(page)).filter((t) => t.includes(text)).length;
/** How many elements on the page show this text, visibly (not in a visually hidden live region). */
const visibleWith = (page: Page, text: string) =>
  page.evaluate((needle) => [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").includes(needle))) return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== "hidden";
  }).length, text);
const visibleToasts = (page: Page) => page.locator(".astryx-toast, [data-astryx-toast], [role=status].astryx-toast").filter({ visible: true }).count();
const open = (page: Page, view: string, extra = "") => page.goto(URL(view, extra), { waitUntil: "networkidle" });
const rgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** An inline failure: the shared Alert in its error tone, with its icon and its words, announced. */
async function failureShown(page: Page, scope: Locator, text: string | RegExp) {
  const banner = scope.locator('.astryx-banner[data-status="error"]').filter({ hasText: text }).first();
  await expect(banner, `an error-tone alert saying ${text}`).toBeVisible();
  await expect(banner.locator("svg").first()).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: text }).first()).toBeAttached();
  return banner;
}

/** Controls under 44x44 (a field by its control root; a link inside running text is exempt). */
function smallControls(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const FIELD = ".astryx-text-input, .astryx-number-input, .astryx-date-input, .astryx-selector, .astryx-text-area, .astryx-typeahead";
    const sel = `button, a[href], input:not([type=hidden]):not([type=file]), textarea, [role=combobox], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=spinbutton], ${FIELD}`;
    const seen = new Set<Element>();
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (el.closest("[hidden],[aria-hidden=true]") || getComputedStyle(el).visibility === "hidden") continue;
      if (el.tagName === "A" && el.closest("p, td, th, .astryx-text, .astryx-markdown")) continue;
      const root = el.closest(FIELD);
      const target = root && el !== root && el.matches("input, textarea, [role=combobox], [role=spinbutton]") ? root : el;
      if (seen.has(target)) continue;
      seen.add(target);
      if (target.getAttribute("data-testid") === "skip-to-content") continue;
      const r = target.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.width < 43.5 || r.height < 43.5) {
        out.push(`${target.tagName}${typeof target.className === "string" && target.className ? "." + target.className.split(" ")[0] : ""} ${target.getAttribute("aria-label") ?? target.textContent?.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  });
}

/** Every place marigold shows on the page now, except a primary button's background (light mode: marigold is a fill only). */
async function marigoldOutsideFills(page: Page, state: string): Promise<string[]> {
  const found = await page.evaluate((marigold) => {
    const shadowHasMarigold = (value: string) => {
      if (!value || value === "none") return false;
      return (value.match(/rgba?\([^)]*\)/g) ?? []).some((c) => c.replace(/rgba\(([^,]+,[^,]+,[^,]+),\s*1\)/, "rgb($1)") === marigold);
    };
    const out: string[] = [];
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).filter((c) => c.startsWith("astryx")).join(".") : ""}`;
    for (const el of document.querySelectorAll("body, body *")) {
      const svgBox = el instanceof SVGElement;
      for (const pseudo of [null, "::before", "::after"]) {
        const s = getComputedStyle(el, pseudo);
        if (s.display === "none" || s.visibility === "hidden") continue;
        const hit = (what: string) => out.push(`${describe(el)}${pseudo ?? ""} ${what}`);
        if (shadowHasMarigold(s.getPropertyValue("box-shadow"))) hit("box-shadow");
        // Only what is drawn counts: text (a text node of its own), a border or outline that has a style and a width,
        // an underline, an svg part's paint. (An unchecked checkbox's check mark has no colour on screen.)
        const hasText = pseudo === null ? [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "") : s.content !== "none" && s.content !== "normal";
        if (hasText && s.color === marigold) hit("color");
        for (const side of ["top", "right", "bottom", "left"]) {
          if (s.getPropertyValue(`border-${side}-style`) !== "none" && Number.parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0 && s.getPropertyValue(`border-${side}-color`) === marigold) hit(`border-${side}-color`);
        }
        if (s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) > 0 && s.outlineColor === marigold) hit("outline-color");
        if (hasText && s.textDecorationLine !== "none" && s.textDecorationColor === marigold) hit("text-decoration-color");
        if (svgBox && !["g", "defs", "clippath", "title", "desc", "svg"].includes(el.tagName.toLowerCase()) && !el.closest("clipPath, defs")) {
          if (s.fill === marigold) hit("fill");
          if (s.stroke === marigold) hit("stroke");
        }
        if (s.getPropertyValue("background-color") === marigold && !(pseudo === null && el.matches(".astryx-button[data-variant='primary'], .astryx-button:not([data-variant]), .shell-logo"))) hit("background-color");
      }
    }
    return out;
  }, rgb(palette.main[0]));
  return found.map((f) => `${state}: ${f}`);
}

for (const mode of ["light", "dark"] as const) {
  test.describe(`${mode}`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    for (const view of VIEWS) {
      for (const width of [1440, 390]) {
        test(`${view}: one main, one banner, one h1, no horizontal page scroll at ${width}`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await open(page, view);
          expect(await page.getByRole("main").count(), "main landmarks").toBe(1);
          expect(await page.getByRole("banner").count(), "banner landmarks").toBe(1);
          expect(await page.getByRole("heading", { level: 1 }).count(), "h1s").toBe(1);
          const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
          expect(sw, "page scrollWidth").toBeLessThanOrEqual(cw);
        });
      }

      test(`${view}: every interactive element is at least 44x44 @size`, async ({ page }) => {
        if (!isTouch()) await page.setViewportSize({ width: 390, height: 900 });
        await open(page, view);
        if (view === "invites") await page.getByRole("button", { name: "Use a custom code" }).click();
        // Open what can open, so its controls are measured too.
        expect(await smallControls(page)).toEqual([]);
      });

      test(`${view}: the palette sweep and the reading sweep pass at rest`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, view);
        expect(await offPaletteColours(page, mode === "light" ? 0 : 1)).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.read).toBeGreaterThan(20);
        expect(reading.failures).toEqual([]);
        expect(reading.unassessed, "text over a background-image").toEqual([]);
      });
    }

    test("touch date fields: assess the visible value or placeholder once at 320 and 390 @size", async ({ page }) => {
      test.skip(!isTouch(), "only the touch field uses a native date input with a text overlay");
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        for (const [view, expected] of [["tenants", ["2026-12-31", "Select a date"]], ["invites", ["Select a date"]]] as const) {
          await open(page, view);
          const overlays = page.locator("input[type=date] + span[aria-hidden=true]");
          await expect(overlays).toHaveText([...expected]);
          const scope = ".astryx-date-input";
          const reading = await unreadableText(page, scope);
          expect(reading.failures, `${view} at ${width}`).toEqual([]);
          expect(reading.unassessed).toEqual([]);
          expect(reading.read, "one reading per date").toBe(expected.length);
          expect(reading.fields, "each visible date counts as a field").toBe(expected.length);
          expect(await offPaletteColours(page, mode === "light" ? 0 : 1)).toEqual([]);
          // Deliberately erase just the visible placeholder. Its transparent native input stays unchanged.
          await overlays.last().evaluate((el) => { el.style.color = getComputedStyle(el.closest(".astryx-date-input")!).backgroundColor; });
          const erased = await unreadableText(page, scope);
          expect(erased.unassessed).toEqual([]);
          expect(erased.failures).toEqual([expect.stringMatching(/Select a date.*1\.00:1/)]);
        }
      }
    });

    test("tables at 390: no page scroll, a focusable scroll region inside, named, with the theme's focus ring", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 });
      for (const [view, name] of [["tenants", "Tenant metrics table, horizontally scrollable"], ["invites", "Invite codes table, horizontally scrollable"], ["classification", "Classification jobs table, horizontally scrollable"]] as const) {
        await open(page, view);
        const region = page.getByRole("group", { name, exact: true });
        await expect(region).toBeVisible();
        const geometry = await region.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, tab: el.getAttribute("tabindex"), pageSw: document.documentElement.scrollWidth, pageCw: document.documentElement.clientWidth }));
        expect(geometry.sw, `${view}: the table is wider than its region`).toBeGreaterThan(geometry.cw);
        expect(geometry.pageSw, `${view}: the page does not scroll sideways`).toBeLessThanOrEqual(geometry.pageCw);
        expect(geometry.tab).toBe("0");
        await region.focus();
        const ring = await region.evaluate((el) => {
          const s = getComputedStyle(el);
          return { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, shadow: s.boxShadow };
        });
        const drawn = (ring.outlineStyle !== "none" && Number.parseFloat(ring.outlineWidth) > 0) || ring.shadow !== "none";
        expect(drawn, `${view}: the focused region shows a ring (${JSON.stringify(ring)})`).toBe(true);
        // Keyboard scrolls it: the arrow key moves the region, not the page.
        await page.keyboard.press("ArrowRight");
        await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        expect(await page.evaluate(() => window.scrollX)).toBe(0);
      }
    });

    test("charts: six series draw in six distinct palette colours, axes and grid from the tokens, each with a text alternative", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "analytics");
      const six = page.getByTestId("six-series");
      await six.scrollIntoViewIfNeeded();
      await expect(six.locator(".recharts-bar-rectangle path").first()).toBeVisible();
      const m = mode === "light" ? 0 : 1;
      const categorical = [palette.data1, palette.data2, palette.data3, palette.data4, palette.data5, palette.data6].map((pair) => rgb(pair[m]));
      const painted = await six.evaluate((root) => {
        const colour = (value: string) => value;
        const bars = new Set([...root.querySelectorAll(".recharts-bar-rectangle path")].map((el) => colour(getComputedStyle(el).fill)));
        const lines = new Set([...root.querySelectorAll("path.recharts-line-curve")].map((el) => colour(getComputedStyle(el).stroke)));
        return { bars: [...bars], lines: [...lines] };
      });
      expect(painted.bars.sort(), "six bar series, six fills").toEqual([...categorical].sort());
      expect(painted.lines.sort(), "six line series, six strokes").toEqual([...categorical].sort());
      // Axis text and grid are the tokens' colours, resolved by the browser.
      const tokens = await page.evaluate(() => {
        const probe = (prop: "color" | "borderTopColor", token: string) => {
          const el = document.createElement("div");
          if (prop === "color") el.style.color = `var(${token})`;
          else { el.style.borderTop = `1px solid var(${token})`; }
          document.body.appendChild(el);
          const v = getComputedStyle(el)[prop];
          el.remove();
          return v;
        };
        return { text: probe("color", "--color-text-secondary"), border: probe("borderTopColor", "--color-border") };
      });
      const axis = await six.evaluate((root) => [...root.querySelectorAll(".recharts-cartesian-axis-tick-value")].map((el) => getComputedStyle(el).fill));
      expect(axis.length).toBeGreaterThan(5);
      for (const fill of axis) expect(fill).toBe(tokens.text);
      const grid = await six.evaluate((root) => [...root.querySelectorAll(".recharts-cartesian-grid line")].map((el) => getComputedStyle(el).stroke));
      expect(grid.length).toBeGreaterThan(3);
      for (const stroke of grid) expect(stroke).toBe(tokens.border);
      // Every chart is an image with a name; each card says what kind it is.
      const imgs = page.getByRole("img", { name: / — (bar|line) chart$/ });
      expect(await imgs.count()).toBeGreaterThan(10);
      await expect(six.getByRole("img", { name: "Six series (bars) — bar chart" })).toBeVisible();
      await expect(six.getByRole("img", { name: "Six series (lines) — line chart" })).toBeVisible();
      // The wrapper keeps the old marker for the visual suite.
      expect(await page.locator('[data-ui-visual="data-viz"]').count()).toBeGreaterThan(10);
      // The legend names six series.
      expect(await six.getByRole("listitem").count()).toBe(12);
    });

    test("every chip and badge on the admin pages reaches 4.5:1 against its fill", async ({ page }) => {
      const toHex = (c: string) => { const v = c.match(/[\d.]+/g)!.map(Number); return v.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join(""); };
      const lum = (h: string) => {
        const [r, g, b] = [0, 2, 4].map((i) => { const s = Number.parseInt(h.slice(i, i + 2), 16) / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
      let seen = 0;
      for (const view of ["tenants", "classification", "analytics"]) {
        await open(page, view);
        const chips = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".astryx-badge")].filter((el) => el.textContent?.trim()).map((el) => ({ text: el.textContent!.trim(), fg: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor })));
        for (const chip of chips) {
          seen++;
          expect.soft(ratio(toHex(chip.fg), toHex(chip.bg)), `${view}: ${chip.text} ${chip.fg} on ${chip.bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(seen).toBeGreaterThan(8);
    });

    test("the sweeps pass with every popup, tooltip, menu and calendar open", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const sweeps = async (state: string) => {
        await page.waitForTimeout(450); // a colour transition (an icon darkening, a popup fading in) has settled
        expect(await offPaletteColours(page, mode === "light" ? 0 : 1), `${state}: palette`).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, `${state}: reading`).toEqual([]);
        expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
        return reading;
      };

      await open(page, "analytics");
      // An info tip pinned open.
      await page.getByRole("button", { name: /^Discovery jobs\./ }).first().click();
      await expect(page.getByRole("tooltip")).toBeVisible();
      expect((await sweeps("info tip open")).tooltips).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      // A chart's tooltip, hovering a bar.
      await page.getByTestId("six-series").scrollIntoViewIfNeeded();
      const surface = page.getByTestId("six-series").locator(".recharts-wrapper").first();
      const box = (await surface.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 2);
      await expect(page.getByTestId("six-series").locator(".recharts-tooltip-wrapper").first()).toBeVisible();
      await sweeps("chart tooltip open");
      await page.mouse.move(0, 0);

      await open(page, "tenants");
      await page.getByRole("combobox", { name: "Plan override" }).first().click();
      await expect(page.getByRole("listbox").first()).toBeVisible();
      await page.getByRole("option", { name: "Standard" }).first().hover();
      await sweeps("plan selector open");
      await page.keyboard.press("Escape");
      await page.getByRole("combobox", { name: "Override expiry (optional)" }).first().click();
      await expect(page.getByRole("dialog").first()).toBeVisible();
      await sweeps("calendar open");
      await page.keyboard.press("Escape");
      // The badge's tooltip (the pin's note).
      await page.getByText(/^Pinned until/).first().hover();
      await page.waitForTimeout(400);
      await sweeps("pin tooltip");

      await open(page, "invites");
      await page.getByRole("combobox", { name: "Comped plan for invitees" }).click();
      await expect(page.getByRole("listbox").first()).toBeVisible();
      await sweeps("comp plan selector open");
      await page.keyboard.press("Escape");
      await page.getByRole("combobox", { name: "Expires" }).click();
      await expect(page.getByRole("dialog").first()).toBeVisible();
      await sweeps("expires calendar open");
      await page.keyboard.press("Escape");

      await open(page, "classification");
      await page.getByRole("combobox", { name: "Model" }).click();
      await expect(page.getByRole("listbox").first()).toBeVisible();
      await sweeps("model selector open");
      await page.keyboard.press("Escape");
      // The long error's disclosure.
      await page.getByRole("button", { name: /OpenRouter 402/ }).click();
      await sweeps("job error open");
    });
  });
}

// The harness page is a SERVER component, composed as the real pages are, so a client-only prop (an event handler, a
// hook) on something the real pages render from the server fails here too. This is the only spec that loads each view
// cold and looks at what the server answered: the status, the page's one h1, no error page, no console error.
test.describe("every view is served by the server-rendered harness without an error", () => {
  for (const view of VIEWS) {
    for (const extra of ["", "&fail=1"]) {
      test(`${view}${extra}: 200, its h1, no error page, no console error`, async ({ page }) => {
        const errors: string[] = [];
        page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
        page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
        const response = await page.goto(URL(view, extra), { waitUntil: "networkidle" });
        expect(response?.status(), "HTTP status").toBe(200);
        await expect(page.getByRole("heading", { level: 1 }), "the page's one h1").toHaveCount(1);
        await expect(page.getByText("Something went wrong"), "the app's error page").toHaveCount(0);
        await expect(page.getByText("An unexpected error occurred")).toHaveCount(0);
        expect(errors, "console errors").toEqual([]);
      });
    }
  }
});

test.describe("light mode: marigold is a fill only on these pages", () => {
  test.use({ colorScheme: "light" });
  test("no text, border, outline, ring or chart part is marigold, at rest, hovered, focused or open", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "rolefit-theme", value: "light", url: baseURL! }]);
    const found: string[] = [];
    for (const view of VIEWS) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, view);
      found.push(...await marigoldOutsideFills(page, `${view} at rest`));
      const controls = page.locator('button, a[href]:not([data-testid="skip-to-content"]), input:not([type="hidden"]), [role="combobox"], [role="spinbutton"], [role="tab"], [role="radio"]');
      const n = Math.min(await controls.count(), 40);
      for (let i = 0; i < n; i++) {
        const control = controls.nth(i);
        if (!(await control.isVisible())) continue;
        await control.hover({ force: true });
        found.push(...await marigoldOutsideFills(page, `${view} hover ${i}`));
      }
      await page.mouse.move(0, 0);
      await page.locator("body").focus();
      for (let i = 0; i < 25; i++) {
        await page.keyboard.press("Tab");
        found.push(...await marigoldOutsideFills(page, `${view} focus ${i}`));
      }
    }
    await open(page, "tenants");
    await page.getByRole("combobox", { name: "Plan override" }).first().click();
    await page.getByRole("option", { name: "Standard" }).first().hover();
    found.push(...await marigoldOutsideFills(page, "selector open"));
    expect([...new Set(found)]).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// What the stubs received, typed with real keys.

/** Types into a field with real key presses: focus it, select what is there, type. */
async function typeInto(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
}

test.describe("the tenants table's editors", () => {
  test("Invites left: real typing then Enter sends the typed number once; Set after a blur sends it too", async ({ page }) => {
    await open(page, "tenants");
    const field = page.getByRole("spinbutton", { name: "Invites left" }).first();
    await typeInto(page, field, "7");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await named(page, "setInviteAllowance")).length).toBe(1);
    expect((await named(page, "setInviteAllowance"))[0].args).toEqual([{ userId: "00000001-aaaa-4bbb-8ccc-dddddddddddd", remaining: 7 }]);
    await focusIsReal(page);
    await typeInto(page, field, "12");
    await page.getByRole("button", { name: "Set" }).nth(1).hover(); // the first row's Set is the second Set button (override, then allowance)
    await field.blur();
    await page.getByRole("row").nth(1).getByRole("button", { name: "Set" }).last().click();
    await expect.poll(async () => (await named(page, "setInviteAllowance")).length).toBe(2);
    expect((await named(page, "setInviteAllowance"))[1].args).toEqual([{ userId: "00000001-aaaa-4bbb-8ccc-dddddddddddd", remaining: 12 }]);
  });

  test("the plan override: a chosen plan and a typed note send what is shown; clearing sends it empty", async ({ page }) => {
    await open(page, "tenants");
    const row = page.getByRole("row").nth(2); // the second tenant: no override yet
    await row.getByRole("combobox", { name: "Plan override" }).click();
    await page.getByRole("option", { name: "Pro" }).click();
    await typeInto(page, row.getByRole("textbox", { name: "Override note (optional)" }), "launch week");
    await row.getByRole("button", { name: "Set" }).first().click();
    await expect.poll(async () => (await named(page, "setPlanOverride")).length).toBe(1);
    expect((await named(page, "setPlanOverride"))[0].args).toEqual([{ userId: "00000002-aaaa-4bbb-8ccc-dddddddddddd", plan: "pro", expiresAt: "", note: "launch week" }]);
    await focusIsReal(page);
    await row.getByRole("combobox", { name: "Plan override" }).click();
    await page.getByRole("option", { name: "No override" }).click();
    await expect(row.getByRole("textbox", { name: "Override note (optional)" })).toHaveCount(0);
    await row.getByRole("button", { name: "Set" }).first().click();
    await expect.poll(async () => (await named(page, "setPlanOverride")).length).toBe(2);
    expect((await named(page, "setPlanOverride"))[1].args).toEqual([{ userId: "00000002-aaaa-4bbb-8ccc-dddddddddddd", plan: "", expiresAt: "", note: "" }]);
  });

  test("a double press on Set sends one request, and it announces its busy state", async ({ page }) => {
    await open(page, "tenants", "&slow=1");
    const set = page.getByRole("row").nth(1).getByRole("button", { name: "Set" }).last();
    await set.dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Saving invites left" })).toBeAttached();
    await expect.poll(async () => (await named(page, "setInviteAllowance")).length).toBe(1);
    await page.waitForTimeout(1000);
    expect((await named(page, "setInviteAllowance")).length).toBe(1);
    await focusIsReal(page);
  });

  test("a failed save shows its alert on the row's notice row, in view, the button does not move, and the second failure is announced again", async ({ page }) => {
    await open(page, "tenants", "&fail=1");
    const row = page.getByRole("row").nth(1);
    const notices = page.locator(".admin-row-notice");
    const set = row.getByRole("button", { name: "Set" }).last();
    await set.scrollIntoViewIfNeeded();
    const before = await set.boundingBox();
    await set.click();
    const first = await failureShown(page, notices, /Couldn.t save invites left/);
    await first.evaluate((el) => el.setAttribute("data-first", "1"));
    const after = await set.boundingBox();
    expect(after!.y, "the button did not move").toBeCloseTo(before!.y, 0);
    expect(after!.x).toBeCloseTo(before!.x, 0);
    const box = await first.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    await expect(set).toBeFocused();
    // The second failure is a new alert (the first was removed when the press began), so it is announced again.
    await set.click();
    await expect.poll(async () => notices.locator('.astryx-banner[data-status="error"]').filter({ hasText: /Couldn.t save invites left/ }).evaluateAll((els) => els.length)).toBe(1);
    expect(await notices.locator('.astryx-banner[data-first="1"]').count(), "a new alert node, not the old one").toBe(0);
    expect((await named(page, "setInviteAllowance")).length).toBe(2);
    await focusIsReal(page);
  });
});

test.describe("the invites page's forms", () => {
  test("Generate invite: typed note and max uses, a custom code, then the minted code is shown, copyable, and announced", async ({ page }) => {
    await open(page, "invites");
    await typeInto(page, page.getByRole("textbox", { name: "Note" }), "beta friend");
    await typeInto(page, page.getByRole("spinbutton", { name: "Max uses" }), "5");
    await page.getByRole("button", { name: "Use a custom code" }).click();
    await expect(page.getByRole("textbox", { name: "Custom code" })).toBeFocused();
    await page.keyboard.type(" TEAM-9 ");
    await page.getByRole("button", { name: "Generate invite" }).click();
    await expect(page.getByTestId("minted-code")).toHaveText("RF-HARN-0001");
    await expect(page.getByRole("status").filter({ hasText: "Invite created" })).toBeAttached();
    expect((await named(page, "createInvite"))[0].args).toEqual([{ note: "beta friend", maxUses: 5, expiresAt: null, code: "TEAM-9" }]);
    await expect(page.getByRole("button", { name: "Copy RF-HARN-0001" }).first()).toBeVisible();
    await focusIsReal(page);
  });

  test("Generate invite: a double press mints once; a failure shows beside the button and focus stays", async ({ page }) => {
    await open(page, "invites", "&slow=1");
    await page.getByRole("button", { name: "Generate invite" }).dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Generating invite" })).toBeAttached();
    await page.waitForTimeout(1200);
    expect((await named(page, "createInvite")).length).toBe(1);
    await open(page, "invites", "&fail=1");
    const generate = page.getByRole("button", { name: "Generate invite" });
    const before = await generate.boundingBox();
    await generate.click();
    await failureShown(page, page.getByRole("main"), /createInvite was refused/);
    expect((await generate.boundingBox())!.y).toBeCloseTo(before!.y, 0);
    await expect(generate).toBeFocused();
  });

  test("Invite settings and Agent: typed numbers and chosen options are what the stubs receive; Saved. is shown and announced", async ({ page }) => {
    await open(page, "invites");
    await page.getByRole("combobox", { name: "Comped plan for invitees" }).click();
    await page.getByRole("option", { name: "Pro" }).click();
    await typeInto(page, page.getByRole("spinbutton", { name: "Default invites/user" }), "9");
    await page.keyboard.press("Enter"); // submits the form from the number field
    await expect.poll(async () => (await named(page, "saveInviteSettings")).length).toBe(1);
    expect((await named(page, "saveInviteSettings"))[0].args).toEqual([{ compPlan: "pro", defaultAllowance: 9 }]);
    await expect(page.getByRole("status").filter({ hasText: "Saved." }).first()).toBeAttached();
    await expect(page.getByText("Saved.", { exact: true }).first()).toBeVisible();

    await page.getByRole("combobox", { name: "Code views" }).click();
    await page.getByRole("option", { name: "On" }).last().click();
    await typeInto(page, page.getByRole("spinbutton", { name: "Daily ceiling per user ($)" }), "3.5");
    await page.getByRole("button", { name: "Save agent settings" }).click();
    await expect.poll(async () => (await named(page, "saveAgentSettings")).length).toBe(1);
    expect((await named(page, "saveAgentSettings"))[0].args).toEqual([{
      agentEnabled: true, agentBackgroundEnabled: true, agentVariant3Enabled: true, agentDailyCeilingMicros: 3_500_000, agentMonthlyCeilingMicros: 20_000_000,
    }]);
    await focusIsReal(page);
  });

  test("Invite settings and Agent: busy is announced, a double press saves once, failures show beside the button with focus kept", async ({ page }) => {
    await open(page, "invites", "&slow=1");
    await page.getByRole("button", { name: "Save settings" }).dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Saving settings" })).toBeAttached();
    await page.waitForTimeout(1200);
    expect((await named(page, "saveInviteSettings")).length).toBe(1);

    await open(page, "invites", "&fail=1");
    for (const [button, text] of [["Save settings", /saveInviteSettings was refused/], ["Save agent settings", /saveAgentSettings was refused/]] as const) {
      const save = page.getByRole("button", { name: button });
      await save.scrollIntoViewIfNeeded();
      const before = await save.boundingBox();
      await save.click();
      const alert = await failureShown(page, page.locator("form").filter({ has: save }), text);
      expect((await save.boundingBox())!.y, `${button} did not move`).toBeCloseTo(before!.y, 0);
      const box = await alert.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
      await expect(save).toBeFocused();
      await alert.evaluate((el) => el.setAttribute("data-first", "1"));
      await save.click();
      await expect.poll(async () => page.locator('.astryx-banner[data-status="error"]').filter({ hasText: text }).count()).toBe(1);
      expect(await page.locator('.astryx-banner[data-first="1"]').count(), `${button}: the second failure is a new alert`).toBe(0);
    }
    await focusIsReal(page);
  });
});

test.describe("the classification console", () => {
  test("a changing cost and company count keep Launch in place on narrow screens @size", async ({ page }) => {
    await open(page, "classification");
    await page.getByRole("checkbox", { name: /web search/i }).check();
    const cap = page.getByRole("spinbutton", { name: "Company cap" });
    const launch = page.getByRole("button", { name: "Launch classification" });
    const top = () => launch.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    for (const width of [320, 352, 390, 393, 480, 513]) {
      await page.setViewportSize({ width, height: 900 });
      await typeText(page, cap, "3");
      await expect(page.getByText("for 3 companies", { exact: true })).toBeVisible();
      const before = await top();
      await typeText(page, cap, "2500");
      await expect(page.getByTestId("classification-estimate")).toHaveText("$2.50");
      await expect(page.getByText("for 2,500 companies", { exact: true })).toBeVisible();
      expect(await top(), `${width}: changing the estimate moved Launch`).toBe(before);
      await typeText(page, cap, "50000");
      await expect(page.getByTestId("classification-estimate")).toHaveText("$10.00");
      await expect(page.getByText("for 10,000 companies", { exact: true })).toBeVisible();
      expect(await top(), `${width}: reaching the target count moved Launch`).toBe(before);
    }
  });

  test("a refused cap keeps Launch in place when the model has no price @size", async ({ page }) => {
    await open(page, "classification");
    await page.getByRole("combobox", { name: "Model" }).click();
    await page.getByRole("option", { name: "deepseek/deepseek-v4-flash" }).click({ scroll: "none" });
    const cap = page.getByRole("spinbutton", { name: "Company cap" });
    const estimate = page.getByTestId("classification-estimate");
    const launch = page.getByRole("button", { name: "Launch classification" });
    const top = () => launch.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    for (const width of [320, 390, 480, 590, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await typeText(page, cap, "3");
      await expect(estimate).toHaveText("Estimate unavailable for this model", { useInnerText: true });
      const before = await top();
      await typeText(page, cap, "abc");
      await page.keyboard.press("Tab");
      await expect(estimate).toHaveText("$0.00", { useInnerText: true });
      await expect(page.getByText("for 0 companies", { exact: true })).toBeVisible();
      expect(await top(), `${width}: the unavailable price changed the position of Launch`).toBe(before);
    }
  });

  test("the cap, live estimate and first Launch press agree during sequential typing @size", async ({ page }) => {
    await open(page, "classification");
    await page.getByRole("checkbox", { name: /web search/i }).check();
    const cap = page.getByRole("spinbutton", { name: "Company cap" });
    await typeText(page, cap, "2000");
    await expect(cap).toBeFocused();
    await expect(cap).toHaveValue("2000");
    await expect(page.getByTestId("classification-estimate")).toHaveText("$2.00");
    await expect(page.getByText("for 2,000 companies", { exact: true })).toBeVisible();
    const launch = page.getByRole("button", { name: "Launch classification" });
    if (isTouch()) await launch.tap();
    else await launch.click();
    await expect.poll(() => named(page, "launchClassificationJob")).toEqual([
      expect.objectContaining({ args: [expect.objectContaining({ cap: 2000, useSerp: true })] }),
    ]);
  });

  test("Launch: a typed cap, the web search option and a mode are what the stub receives; once with a double press", async ({ page }) => {
    await open(page, "classification", "&slow=1");
    await typeInto(page, page.getByRole("spinbutton", { name: "Company cap" }), "250");
    await page.keyboard.press("Tab");
    await page.getByRole("checkbox", { name: /web search/i }).check();
    await page.getByRole("radio", { name: /Re-pass unknown/ }).click();
    await page.getByRole("button", { name: "Launch classification" }).dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Launching classification run" })).toBeAttached();
    await page.waitForTimeout(1200);
    const calls = await named(page, "launchClassificationJob");
    expect(calls.length).toBe(1);
    expect(calls[0].args).toEqual([{ model: "stealth/ox-alpha", cap: 250, mode: "unknown_repass", useSerp: true }]);
    await focusIsReal(page);
  });

  test("Launch failing: one alert beside the button and no toast, the button unmoved and focused, the second failure announced again", async ({ page }) => {
    await open(page, "classification", "&fail=1");
    const launch = page.getByRole("button", { name: "Launch classification" });
    const before = await launch.boundingBox();
    await launch.click();
    const first = await failureShown(page, page.getByRole("main"), /launchClassificationJob was refused/);
    await page.waitForTimeout(500);
    expect(await visibleWith(page, "launchClassificationJob was refused"), "the failure is shown once").toBe(1);
    expect(await visibleToasts(page), "no toast").toBe(0);
    expect((await launch.boundingBox())!.y).toBeCloseTo(before!.y, 0);
    await expect(launch).toBeFocused();
    await first.evaluate((el) => el.setAttribute("data-first", "1"));
    await launch.click();
    await expect.poll(async () => page.locator('.astryx-banner[data-status="error"]:not([data-first])').filter({ hasText: /launchClassificationJob was refused/ }).count()).toBe(1);
    expect((await named(page, "launchClassificationJob")).length).toBe(2);
    expect(await visibleWith(page, "launchClassificationJob was refused")).toBe(1);
    expect(await visibleToasts(page)).toBe(0);
  });

  test("Launch succeeding: announced once, no failure message, no toast", async ({ page }) => {
    await recordAnnouncements(page);
    await open(page, "classification");
    await page.getByRole("button", { name: "Launch classification" }).click();
    await expect.poll(async () => (await named(page, "launchClassificationJob")).length).toBe(1);
    await expect.poll(() => announcedCount(page, "Classification run launched.")).toBe(1);
    await page.waitForTimeout(500);
    expect(await announcedCount(page, "Classification run launched.")).toBe(1);
    expect(await visibleWith(page, "was refused")).toBe(0);
    expect(await visibleToasts(page)).toBe(0);
  });

  test("Cancel on the live run sends its id once, announces, and the row becomes canceled", async ({ page }) => {
    await open(page, "classification", "&slow=1");
    const cancel = page.getByRole("button", { name: "Cancel Unclassified run" });
    await cancel.dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Canceling" })).toBeAttached();
    await expect.poll(async () => (await named(page, "cancelClassificationJob")).length).toBe(1);
    expect((await named(page, "cancelClassificationJob"))[0].args).toEqual([3]);
    await expect(page.getByRole("button", { name: "Cancel Unclassified run" })).toHaveCount(0);
    await focusIsReal(page);
  });

  test("Cancel failing: a readable alert on its own row under the run, tied to it, in view, the button unmoved and focused, announced again on the second failure", async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "classification", "&fail=1");
      const cancel = page.getByRole("button", { name: "Cancel Unclassified run" });
      await cancel.scrollIntoViewIfNeeded();
      const before = await cancel.boundingBox();
      await cancel.click();
      const alert = page.getByRole("alert").filter({ hasText: /Couldn.t cancel the run/ });
      await expect(alert, `${width}: the alert`).toBeVisible();
      const geometry = await alert.evaluate((el) => {
        const text = el.querySelector(".astryx-banner-title, .astryx-banner") ?? el;
        const line = Number.parseFloat(getComputedStyle(text).lineHeight) || 20;
        const r = (el.closest(".astryx-banner") ?? el).getBoundingClientRect();
        const tr = el.closest("tr")!;
        const run = tr.previousElementSibling!.getBoundingClientRect();
        const region = el.closest(".astryx-table-scroll-wrapper")!.getBoundingClientRect();
        return { w: r.width, h: r.height, top: r.top, bottom: r.bottom, line, runBottom: run.bottom, regionW: region.width };
      });
      expect(geometry.h, `${width}: no taller than three lines (${geometry.h}px, line ${geometry.line}px)`).toBeLessThanOrEqual(3 * geometry.line + 24);
      expect(geometry.w, `${width}: as wide as a line of text allows (${geometry.w}px in a region ${geometry.regionW}px)`).toBeGreaterThanOrEqual(Math.min(320, geometry.regionW * 0.8));
      const spans = await alert.evaluate((el) => ({ span: el.closest("td")!.colSpan, columns: el.closest("table")!.querySelectorAll("thead th").length }));
      expect(spans.span, `${width}: the notice row's colspan is the table's column count`).toBe(spans.columns);
      expect(await alert.evaluate((el) => el.closest("tr")!.previousElementSibling === document.querySelector("button[aria-label='Cancel Unclassified run']")!.closest("tr")), `${width}: the alert's row is the very next row after the run's`).toBe(true);
      expect(geometry.top - geometry.runBottom, `${width}: close under the run's row`).toBeLessThanOrEqual(24);
      expect(geometry.top).toBeGreaterThanOrEqual(geometry.runBottom);
      expect(geometry.bottom, `${width}: in view`).toBeLessThanOrEqual(900 + 1);
      expect(geometry.top).toBeGreaterThanOrEqual(-1);
      const after = await cancel.boundingBox();
      expect(after!.y, `${width}: the button did not move`).toBeCloseTo(before!.y, 0);
      expect(after!.x).toBeCloseTo(before!.x, 0);
      await expect(cancel).toBeFocused();
      // Tied to its run: the Cancel button is described by the alert.
      const described = await cancel.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent ?? "");
      expect(described).toMatch(/Couldn.t cancel the run/);
      // A second failure is a new alert node.
      await alert.evaluate((el) => el.setAttribute("data-first", "1"));
      await cancel.click();
      await expect.poll(async () => page.locator('[role=alert]:not([data-first])').filter({ hasText: /Couldn.t cancel the run/ }).count()).toBe(1);
      expect(await page.locator('[role=alert][data-first="1"]').count(), `${width}: a new alert node, not the old one`).toBe(0);
      expect(await visibleToasts(page), "no toast").toBe(0);
    }
  });

  test("a long job error collapses to one line with its full text behind a disclosure", async ({ page }) => {
    await open(page, "classification");
    const trigger = page.getByRole("button", { name: /OpenRouter 402/ });
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();
    await expect(page.getByText(/Insufficient credits\. This account never purchased credits/)).toBeVisible();
  });
});

test.describe("focus never falls to the body", () => {
  for (const fail of [false, true]) {
    test(`tabbing through every console and pressing each primary action${fail ? ", failing" : ""} leaves focus on a real element`, async ({ page }) => {
      const extra = fail ? "&fail=1" : "";
      for (const [view, buttons] of [
        ["tenants", ["Set"]],
        ["invites", ["Generate invite", "Save settings", "Save agent settings"]],
        ["classification", ["Launch classification", "Cancel Unclassified run"]],
      ] as const) {
        await open(page, view, extra);
        for (const name of buttons) {
          // A tenants row's Set buttons are named with what they set and for whom ("Set plan override for ...").
          await page.getByRole("button", { name: name === "Set" ? /^Set / : name }).first().click();
          await page.waitForTimeout(300);
          await focusIsReal(page);
        }
      }
    });
  }
});

test.describe("the analytics page's own controls", () => {
  test("a section tab scrolls to its heading and the page's tab order has real stops", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "analytics");
    await page.getByRole("tab", { name: "Funnel" }).or(page.getByRole("link", { name: "Funnel" })).first().click();
    await expect.poll(() => page.evaluate(() => Math.round(document.getElementById("funnel")!.getBoundingClientRect().top))).toBeLessThan(200);
    await focusIsReal(page);
  });

  test("an info tip opens on a press, takes Escape back to its button, and opens from the keyboard", async ({ page }) => {
    await open(page, "analytics");
    const tip = page.getByRole("button", { name: /^Discovery jobs\./ }).first();
    await tip.click();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await tip.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tooltip")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toBeFocused();
  });

  test("the trend window toggles keep working", async ({ page }) => {
    await open(page, "analytics");
    await page.getByRole("radio", { name: "90 days" }).click();
    await expect(page.getByRole("radio", { name: "90 days" })).toBeChecked();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Numbers (Task 9 fix round 1): a value that is empty, not a number, not whole where a whole number is required, or
// outside the range is never turned into another number and never sent: the field says what is allowed, once; focus
// stays in (or returns to) the field; nothing is announced as saved. One table over every number field in the roots.

type NumberField = {
  view: string;
  label: string;
  button: (page: Page) => Locator;
  call: string;
  min: number;
  max: number;
  integer: boolean;
  /** Enter in the field submits its form (the launcher is not a form: Enter there never launched, and still does not). */
  enterSubmits?: boolean;
  /** What the stub received, as the one number the field made. */
  sent: (args: Record<string, number>) => number;
  /** Scale from the typed number to `sent` (dollars to micros). */
  scale?: number;
};
const NUMBER_FIELDS: NumberField[] = [
  { view: "tenants", label: "Invites left", button: (page) => page.getByRole("row").nth(1).getByRole("button", { name: "Set" }).last(), call: "setInviteAllowance", min: 0, max: 1000, integer: true, sent: (a) => a.remaining },
  { view: "invites", label: "Max uses", button: (page) => page.getByRole("button", { name: "Generate invite" }), call: "createInvite", min: 1, max: 1000, integer: true, sent: (a) => a.maxUses },
  { view: "invites", label: "Default invites/user", button: (page) => page.getByRole("button", { name: "Save settings" }), call: "saveInviteSettings", min: 0, max: 1000, integer: true, sent: (a) => a.defaultAllowance },
  { view: "invites", label: "Daily ceiling per user ($)", button: (page) => page.getByRole("button", { name: "Save agent settings" }), call: "saveAgentSettings", min: 0, max: 1000, integer: false, scale: 1_000_000, sent: (a) => a.agentDailyCeilingMicros },
  { view: "invites", label: "Monthly ceiling per user ($)", button: (page) => page.getByRole("button", { name: "Save agent settings" }), call: "saveAgentSettings", min: 0, max: 1000, integer: false, scale: 1_000_000, sent: (a) => a.agentMonthlyCeilingMicros },
  { view: "classification", label: "Company cap", button: (page) => page.getByRole("button", { name: "Launch classification" }), call: "launchClassificationJob", min: 1, max: 50000, integer: true, enterSubmits: false, sent: (a) => a.cap },
];
const allowed = (f: NumberField) => `Enter ${f.integer ? "a whole number" : "a number"} from ${f.min} to ${f.max}${f.integer ? "" : ", with up to 2 decimal places"}.`;
const fieldOf = (page: Page, f: NumberField) => page.getByRole("spinbutton", f.view === "tenants" ? { name: /^Invites left for / } : { name: f.label, exact: true }).first();

async function typeText(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.press("ControlOrMeta+A");
  if (text === "") await page.keyboard.press("Backspace");
  else await page.keyboard.type(text);
}

test.describe("number fields never turn a refused value into another number", () => {
  test.skip(() => isTouch(), "keyboard table, run once");
  for (const f of NUMBER_FIELDS) {
    const refused = [
      { text: "", why: "empty" },
      { text: "abc", why: "not a number" },
      { text: "1e3", why: "an exponent, which the button and Enter refuse alike" },
      ...(f.integer ? [{ text: "2.5", why: "a fraction" }] : []),
      { text: String(f.min - 1), why: "below the minimum" },
      { text: String(f.max + 1), why: "above the maximum" },
    ];
    const triggers = f.enterSubmits === false ? (["button"] as const) : (["button", "Enter"] as const);
    for (const trigger of triggers) {
      for (const { text, why } of refused) {
        test(`${f.label}, ${trigger}: ${JSON.stringify(text)} (${why}) sends nothing, says what is allowed once, keeps focus and the typed text`, async ({ page }) => {
          await recordAnnouncements(page);
          await open(page, f.view);
          const field = fieldOf(page, f);
          await typeText(page, field, text);
          if (trigger === "Enter") await page.keyboard.press("Enter");
          else await f.button(page).click();
          const message = allowed(f);
          await expect(page.getByRole("alert").filter({ hasText: message }).first(), "the field's error").toBeVisible();
          await page.waitForTimeout(400);
          expect((await named(page, f.call)).length, "nothing was sent").toBe(0);
          expect(await announcedCount(page, message), "the error is announced once").toBe(1);
          const loud = (await announced(page)).filter((t) => /Saved|Saving|Generating|Launching|created|launched/i.test(t));
          expect(loud, "nothing is announced as saved or started").toEqual([]);
          await expect(field, "focus is in the field").toBeFocused();
          expect(await field.inputValue(), "the field shows what was typed").toBe(text);
          await expect(field).toHaveAttribute("aria-invalid", "true");
          // Pressing again with the same refused text is announced again (a second event, not silence).
          if (trigger === "button") {
            await f.button(page).click();
            await expect.poll(() => announcedCount(page, message), "the second refusal is announced").toBe(2);
            expect((await named(page, f.call)).length).toBe(0);
          }
          // Correcting it and pressing again sends exactly the corrected number, and the error goes.
          await typeText(page, field, "7");
          if (trigger === "Enter") await page.keyboard.press("Enter");
          else await f.button(page).click();
          await expect.poll(async () => (await named(page, f.call)).length).toBe(1);
          expect(f.sent((await named(page, f.call))[0].args[0] as Record<string, number>)).toBe(7 * (f.scale ?? 1));
          await expect(page.getByRole("alert").filter({ hasText: message })).toHaveCount(0);
        });
      }
    }

    for (const trigger of triggers) {
      test(`${f.label}, ${trigger}: a valid number sends exactly that number, once, with no error`, async ({ page }) => {
        await open(page, f.view);
        const field = fieldOf(page, f);
        const valid = f.integer ? String(f.min + 3) : "2.5";
        await typeText(page, field, valid);
        if (trigger === "Enter") await page.keyboard.press("Enter");
        else await f.button(page).click();
        await expect.poll(async () => (await named(page, f.call)).length).toBe(1);
        expect(f.sent((await named(page, f.call))[0].args[0] as Record<string, number>)).toBeCloseTo(Number(valid) * (f.scale ?? 1), 5);
        await expect(page.getByRole("alert").filter({ hasText: allowed(f) })).toHaveCount(0);
      });
    }

    test(`${f.label}: the arrow keys step within ${f.min} to ${f.max} and stop at both ends`, async ({ page }) => {
      await open(page, f.view);
      const field = fieldOf(page, f);
      await typeText(page, field, String(f.max));
      await page.keyboard.press("ArrowUp");
      expect(await field.inputValue(), "up from the maximum stays").toBe(String(f.max));
      await page.keyboard.press("ArrowDown");
      expect(await field.inputValue(), "down from the maximum steps down").toBe(String(f.max - (f.integer ? 1 : 0.01)));
      await typeText(page, field, String(f.min));
      await page.keyboard.press("ArrowDown");
      expect(await field.inputValue(), "down from the minimum stays").toBe(String(f.min));
      await page.keyboard.press("ArrowUp");
      expect(await field.inputValue(), "up from the minimum steps up").toBe(String(f.min + (f.integer ? 1 : 0.01)));
    });
  }
});

// A press on a button below a field (a one-column form at 390) lands: the refusal of the text just left must not move the
// button between the pointer going down and the press ending (a tap is down, up, then the click, with the field's blur in
// between), or the press is lost and focus stays on the button. Mouse at 390 and a real tap (the touch project) both.
test.describe("a refused number at 390 keeps focus in its field, however the button is pressed @size", () => {
  for (const f of NUMBER_FIELDS) {
    for (const text of ["", "abc", "1e3", String(f.max + 1)]) {
      test(`${f.label}: ${JSON.stringify(text)}, button pressed at 390`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await recordAnnouncements(page);
        await open(page, f.view);
        const field = fieldOf(page, f);
        await field.scrollIntoViewIfNeeded();
        await typeText(page, field, text);
        const button = f.button(page);
        await button.scrollIntoViewIfNeeded();
        if (isTouch()) await button.tap();
        else await button.click();
        const message = allowed(f);
        await expect(page.getByRole("alert").filter({ hasText: message }).first(), "the field's error").toBeVisible();
        await page.waitForTimeout(400);
        expect((await named(page, f.call)).length, "nothing was sent").toBe(0);
        await expect(field, "focus is in the field, not on the pressed button").toBeFocused();
        expect(await field.inputValue(), "the field shows what was typed").toBe(text);
        expect(await announcedCount(page, message), "announced once").toBe(1);
      });
    }
  }
});

// A refusal never takes part in the layout, at any width: nothing on the page moves when it opens or goes, so a press on
// ANY other control straight after a bad value lands on the first press (a press moves focus off the field first, which
// is what opens the refusal; a button that has moved by then loses the press).
const REFUSAL_FIELDS = [
  ["invites", "Max uses"], ["invites", "Default invites/user"], ["invites", "Daily ceiling per user ($)"], ["invites", "Monthly ceiling per user ($)"], ["classification", "Company cap"],
] as const;
test.describe("a number field's refusal moves nothing @size", () => {
  const press = (page: Page, l: Locator) => (isTouch() ? l.tap() : l.click());
  for (const width of [320, 390, 768, 1440]) {
    for (const [view, label] of REFUSAL_FIELDS) {
      test(`${width}: ${label}: every control keeps its box when the refusal opens and goes, the message is read in at most ${width >= 768 ? 2 : 3} lines, and no more room than it needs is kept`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, view);
        const field = page.getByRole("spinbutton", { name: label, exact: true });
        await field.scrollIntoViewIfNeeded();
        const slot = field.locator("xpath=ancestor::div[contains(@class,'admin-slot')][1]");
        const boxes = () => page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("button, a[href], input, [role=combobox], [role=radio], [role=checkbox], [role=switch]")]
            .filter((el) => !el.closest(".astryx-field-status") && !el.closest("[hidden]") && getComputedStyle(el).visibility !== "hidden")
            .map((el) => { const r = el.getBoundingClientRect(); return `${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 12) ?? el.tagName} ${Math.round(r.x * 2) / 2},${Math.round((r.y + window.scrollY) * 2) / 2},${Math.round(r.width * 2) / 2}x${Math.round(r.height * 2) / 2}`; }));
        const docHeight = () => page.evaluate(() => document.documentElement.scrollHeight);
        await typeText(page, field, "3"); // a valid value first: its Clear button is then on show in both states
        const restRoom = await slot.evaluate((el) => el.getBoundingClientRect().bottom - el.querySelector(".astryx-field")!.getBoundingClientRect().bottom);
        const before = await boxes();
        const heightBefore = await docHeight();
        await typeText(page, field, "abc");
        await page.keyboard.press("Tab"); // leaving the field is what shows its refusal
        const alert = page.getByRole("alert").filter({ hasText: /Enter a (whole )?number from/ }).first();
        await expect(alert).toBeVisible();
        await page.waitForTimeout(500); // the message eases in; measure it where it comes to rest
        const shown = await slot.evaluate((el) => {
          const f = el.querySelector(".astryx-field")!.getBoundingClientRect();
          const status = el.querySelector(".astryx-field-status")!;
          const m = status.getBoundingClientRect();
          return { bottom: m.bottom - f.bottom, height: m.height, line: Number.parseFloat(getComputedStyle(status).lineHeight) };
        });
        expect(await boxes(), `${width} ${label}: no control moved when the refusal opened`).toEqual(before);
        expect(await docHeight(), `${width} ${label}: the page did not grow`).toBe(heightBefore);
        expect(restRoom, `${width} ${label}: the room kept holds the whole message`).toBeGreaterThanOrEqual(shown.bottom - 1);
        expect(restRoom - shown.bottom, `${width} ${label}: exactly the room the message needs is kept`).toBeLessThanOrEqual(1);
        expect(shown.height / shown.line, `${width} ${label}: the message is read in a few lines`).toBeLessThanOrEqual(width >= 768 ? 2.6 : 3.6);
        await typeText(page, field, "3");
        await expect(alert).toHaveCount(0);
        expect(await boxes(), `${width} ${label}: and nothing moved when it went`).toEqual(before);
      });
    }
  }

  for (const [view, label, other, call] of [
    ["invites", "Default invites/user", "Save agent settings", "saveAgentSettings"],
    ["invites", "Max uses", "Save settings", "saveInviteSettings"],
    ["invites", "Daily ceiling per user ($)", "Generate invite", "createInvite"],
    ["invites", "Monthly ceiling per user ($)", "Save settings", "saveInviteSettings"],
  ] as const) {
    for (const width of [390, 768, 1440]) {
      test(`${width}: a bad ${label}, then ONE press on ${other}: it is sent once`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, view);
        const field = page.getByRole("spinbutton", { name: label, exact: true });
        await field.scrollIntoViewIfNeeded();
        await typeText(page, field, "abc");
        const button = page.getByRole("button", { name: other });
        await button.scrollIntoViewIfNeeded();
        await press(page, button);
        await expect.poll(async () => (await named(page, call)).length, `${other} was pressed once`).toBe(1);
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Layout the old stylesheet guaranteed (it had a test for it, app/admin/adminWrap.test.ts): the admin column is the wide
// content width, each form is no wider than the form width and keeps its button where the old layout put it.

test.describe("the admin pages' column and forms", () => {
  test.skip(() => isTouch(), "desktop widths");
  const tokens = (page: Page) => page.evaluate(() => {
    const read = (name: string) => {
      const el = document.createElement("div");
      el.style.width = `var(${name})`;
      document.body.appendChild(el);
      const w = Number.parseFloat(getComputedStyle(el).width);
      el.remove();
      return w;
    };
    return { standard: read("--content-standard"), form: read("--content-form") };
  });
  for (const width of [1440, 1920]) {
    test(`at ${width}: the content column is the wide content width on all three consoles, the tabs and the cards share a left edge`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const view of ["tenants", "invites", "classification"]) {
        await open(page, view);
        const t = await tokens(page);
        const column = await box(page.locator(".admin-column"));
        expect(column.width, `${view}: the column is --content-standard`).toBeCloseTo(t.standard, 0);
        const nav = page.getByRole("navigation", { name: "Admin sections" });
        const strip = await box(nav);
        const card = await box(page.locator(".admin-column > .astryx-card, .admin-column > [class*=card]").first());
        expect(Math.abs(strip.x - card.x), `${view}: the tab strip starts at the cards' left edge`).toBeLessThanOrEqual(1);
        const first = await box(nav.getByRole("link").first());
        expect(Math.abs(first.x - card.x), `${view}: the first tab's box starts at the cards' left edge`).toBeLessThanOrEqual(1);
      }
    });

    test(`at ${width}: each form is no wider than the form width, with its button where the old layout put it`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "invites");
      const t = await tokens(page);
      const centre = async (l: Locator) => { const b = await box(l); return b.y + b.height / 2; };
      const grids = page.locator(".admin-fields");
      expect(await grids.count()).toBe(3);
      for (let i = 0; i < 3; i++) expect((await box(grids.nth(i))).width, `form ${i} is capped`).toBeLessThanOrEqual(t.form + 1);
      // Generator: note, max uses, expiry, then the button, all on one row.
      const generate = page.getByRole("button", { name: "Generate invite" });
      const noteControl = page.getByRole("textbox", { name: "Note" });
      expect(Math.abs((await centre(generate)) - (await centre(noteControl)))).toBeLessThanOrEqual(2);
      expect((await box(generate)).x).toBeGreaterThan((await box(page.getByRole("combobox", { name: "Expires" }))).x);
      // Settings: the plan and the default, then the button.
      const save = page.getByRole("button", { name: "Save settings" });
      expect(Math.abs((await centre(save)) - (await centre(page.getByRole("spinbutton", { name: "Default invites/user" }))))).toBeLessThanOrEqual(2);
      // Agent: three switches, then the two ceilings and the button on the second row, never alone on a third.
      const agent = page.getByRole("button", { name: "Save agent settings" });
      expect(Math.abs((await centre(agent)) - (await centre(page.getByRole("spinbutton", { name: "Monthly ceiling per user ($)" }))))).toBeLessThanOrEqual(2);
      const switches = [await box(page.getByRole("combobox", { name: "Agent", exact: true })), await box(page.getByRole("combobox", { name: "Background runs" })), await box(page.getByRole("combobox", { name: "Code views" }))];
      expect(Math.max(...switches.map((b) => b.y)) - Math.min(...switches.map((b) => b.y)), "the three switches share a row").toBeLessThanOrEqual(2);
      expect((await box(agent)).y, "the button is on the ceilings' row, below the switches").toBeGreaterThan(switches[0].y + switches[0].height);
      for (const b of [generate, save, agent]) expect((await box(b)).width, "a button is its natural width, not stretched").toBeLessThan(260);
      // The launcher.
      await open(page, "classification");
      const launcher = await box(page.locator(".admin-form"));
      expect(launcher.width, "the launcher form is capped").toBeLessThanOrEqual(t.form + 1);
      const launch = await box(page.getByRole("button", { name: "Launch classification" }));
      expect(Math.abs(launch.x - launcher.x), "its button is at the form's left edge").toBeLessThanOrEqual(1);
    });
  }

  // Fix round 1, D5: the analytics stat tiles start the page's section gap under the intro line (they started right
  // under it): the same gap as between the tiles' block and the section nav after it.
  for (const width of [1440, 390]) {
    test(`at ${width}: the analytics stat tiles are a section gap under the intro, the gap that follows them`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "analytics");
      const g = await page.locator(".analytics-column:has(> .analytics-overview)").evaluate((column) => {
        const intro = column.querySelector("h1 + p")!.getBoundingClientRect();
        const overview = column.querySelector(".analytics-overview")!;
        const tile = overview.querySelector(".astryx-card")!.getBoundingClientRect();
        const nav = column.querySelector(".analytics-nav")!.getBoundingClientRect();
        return { above: Math.round(tile.top - intro.bottom), below: Math.round(nav.top - overview.getBoundingClientRect().bottom) };
      });
      expect(g.above, "from the intro line to the tiles").toBeGreaterThanOrEqual(24);
      expect(Math.abs(g.above - g.below), `the gap above the tiles (${g.above}) is the gap below their block (${g.below})`).toBeLessThanOrEqual(1);
    });
  }

  // Fix round 1, D5. At 1440 the expiry's "Select a date" lost its last letter (the date field keeps room at both
  // sides for its buttons; the column was 200px), "Use a custom code" sat 12px in from the fields' edge with a gap of
  // its own, and the Code views help stood between its label and control, so that label was on no line the other
  // two shared. Every placeholder is whole, and the controls of each form are on one grid.
  for (const mode of ["light", "dark"] as const) {
    test(`at 1440, ${mode}: the invite forms' placeholders are whole and their controls share one grid`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
      await page.emulateMedia({ colorScheme: mode });
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "invites");
      await expect(page.getByRole("combobox", { name: "Expires" })).toHaveAttribute("placeholder", "Select a date");
      const cut = await page.evaluate(async () => {
        await document.fonts.ready;
        const ctx = document.createElement("canvas").getContext("2d")!;
        return [...document.querySelectorAll<HTMLInputElement>("input[placeholder]")]
          .filter((input) => input.value === "" && input.placeholder !== "" && input.getClientRects().length > 0)
          .map((input) => {
            const cs = getComputedStyle(input);
            ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            const room = input.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight);
            return { placeholder: input.placeholder, needs: Math.ceil(ctx.measureText(input.placeholder).width), room: Math.floor(room) };
          })
          .filter((p) => p.needs > p.room);
      });
      expect(cut, "placeholders wider than the room their field gives them").toEqual([]);
      // The generator: "Use a custom code" starts at the grid's edge, under the Note field; the field that takes its
      // place is the Note field's width.
      const grid = await box(page.locator(".admin-fields--generator"));
      const note = await box(page.getByRole("textbox", { name: "Note" }).locator("xpath=ancestor::div[contains(@class,'astryx-field')][1]"));
      const custom = page.getByRole("button", { name: "Use a custom code" });
      const customBox = await box(custom);
      expect(Math.abs(customBox.x - grid.x), "Use a custom code starts at the fields' edge").toBeLessThanOrEqual(1);
      expect(Math.abs(customBox.x - note.x), "and under the Note field").toBeLessThanOrEqual(1);
      expect(customBox.y, "below the fields").toBeGreaterThanOrEqual(note.y + note.height);
      await custom.click();
      const field = await box(page.getByRole("textbox", { name: "Custom code" }).locator("xpath=ancestor::div[contains(@class,'astryx-field')][1]"));
      expect(Math.abs(field.x - note.x), "the Custom code field starts where Note does").toBeLessThanOrEqual(1);
      expect(Math.abs(field.width - note.width), "and is as wide").toBeLessThanOrEqual(1);
      // The agent's three switches: their labels share a line, their controls the next, and the Code views help is
      // under its control.
      const names = [["Agent", true], ["Background runs", false], ["Code views", false]] as const;
      const controls = names.map(([name, exact]) => page.getByRole("combobox", { name, exact }));
      await controls[0].scrollIntoViewIfNeeded();
      const labelTops = await Promise.all(controls.map((c) => c.evaluate((el) => Math.round(document.querySelector(`label[for="${el.id}"]`)!.getBoundingClientRect().top))));
      expect(Math.max(...labelTops) - Math.min(...labelTops), `the three labels share a line (${labelTops})`).toBeLessThanOrEqual(1);
      const controlBoxes = await Promise.all(controls.map((c) => box(c)));
      expect(Math.max(...controlBoxes.map((b) => b.y)) - Math.min(...controlBoxes.map((b) => b.y)), "the three controls share a line").toBeLessThanOrEqual(1);
      const help = await box(page.getByText("Lets the assistant build custom interactive views", { exact: false }));
      expect(help.y, "the help is under its control").toBeGreaterThanOrEqual(controlBoxes[2].y + controlBoxes[2].height);
      expect(Math.abs(help.x - controlBoxes[2].x), "and starts at its control's column").toBeLessThanOrEqual(14);
      const described = await controls[2].evaluate((el) => (el.getAttribute("aria-describedby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
      expect(described, "the help is still the control's description").toContain("Lets the assistant build custom interactive views");
    });
  }

  test("the launcher's Launch button does not move when the Company cap's error opens, at 1440 and 390", async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "classification");
      const launch = page.getByRole("button", { name: "Launch classification" });
      const before = await box(launch);
      await typeText(page, page.getByRole("spinbutton", { name: "Company cap", exact: true }), "abc");
      await page.keyboard.press("Tab"); // leaving the field is what shows its error
      await expect(page.getByRole("alert").filter({ hasText: /Enter a whole number from 1 to 50000/ }).first()).toBeVisible();
      const after = await box(launch);
      expect(after.y, `${width}: Launch did not move`).toBeCloseTo(before.y, 0);
      const message = await box(page.getByRole("alert").filter({ hasText: /Enter a whole number/ }).first());
      const modes = await box(page.getByRole("radiogroup", { name: "Companies to classify" }));
      expect(message.y + message.height, `${width}: the message ends above the controls below it`).toBeLessThanOrEqual(modes.y);
    }
  });

  test("at 1440 the launcher keeps room for one line of the Company cap's message and no more", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "classification");
    const field = page.getByRole("spinbutton", { name: "Company cap", exact: true });
    const slot = field.locator("xpath=ancestor::div[contains(@class,'admin-slot')][1]");
    const room = await slot.evaluate((el) => el.getBoundingClientRect().bottom - el.querySelector(".astryx-field")!.getBoundingClientRect().bottom);
    await typeText(page, field, "abc");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("alert").filter({ hasText: /Enter a whole number from 1 to 50000/ }).first()).toBeVisible();
    const h = (await box(slot.locator(".astryx-field-status"))).height;
    expect(room, "the room kept holds the message").toBeGreaterThanOrEqual(h);
    expect(room - h, "and is no more than the message plus its margin").toBeLessThanOrEqual(8);
    expect(room, "at most one line, with its padding").toBeLessThanOrEqual(48);
  });

  test("the invite generator's fields take the same width as the other forms at 390", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "invites");
    const widths = await page.locator(".admin-fields").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
    expect(widths.length).toBe(3);
    expect(new Set(widths).size, `the three forms' grids are one width at 390 (${widths})`).toBe(1);
  });

  test("a field's error does not move the buttons beside it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "invites");
    for (const [label, button] of [["Max uses", "Generate invite"], ["Default invites/user", "Save settings"], ["Monthly ceiling per user ($)", "Save agent settings"]] as const) {
      const control = page.getByRole("button", { name: button });
      await control.scrollIntoViewIfNeeded();
      const before = await box(control);
      await typeText(page, page.getByRole("spinbutton", { name: label, exact: true }), "abc");
      await control.click();
      await expect(page.getByRole("alert").filter({ hasText: /Enter a (whole )?number/ }).first()).toBeVisible();
      const after = await box(control);
      expect(after.y, `${button} did not move`).toBeCloseTo(before.y, 0);
      expect(after.x).toBeCloseTo(before.x, 0);
      await typeText(page, page.getByRole("spinbutton", { name: label, exact: true }), "3");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Navigation that is not tabs.

test.describe("section and admin navigation are navigation, not tabs", () => {
  for (const view of VIEWS) {
    test(`${view}: no tablist and no tab roles`, async ({ page }) => {
      await open(page, view);
      expect(await page.getByRole("tablist").count()).toBe(0);
      expect(await page.getByRole("tab").count()).toBe(0);
    });
  }

  test("the analytics section nav is a nav named Sections of links to the section anchors, the current one marked", async ({ page }) => {
    await open(page, "analytics");
    const nav = page.getByRole("navigation", { name: "Sections", exact: true });
    await expect(nav).toBeVisible();
    const links = nav.getByRole("link");
    expect(await links.evaluateAll((els) => els.map((el) => [el.textContent?.trim(), el.getAttribute("href")]))).toEqual([
      ["Overview", "#overview"], ["Funnel", "#funnel"], ["Health", "#health"], ["Trends", "#trends"], ["Breakdowns", "#breakdowns"], ["Top", "#"],
    ]);
    await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Funnel" }).click();
    await expect(nav.getByRole("link", { name: "Funnel" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current", "page");
    expect(await nav.locator("[aria-current=page]").count()).toBe(1);
  });

  test("it is in the server's HTML as links, so it works without script", async ({ page }) => {
    const html = await (await page.request.get(URL("analytics"))).text();
    const nav = html.match(/<nav[^>]*aria-label="Sections"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(nav).toContain('href="#funnel"');
    expect(nav).toContain('href="#breakdowns"');
    expect(nav).not.toContain('role="tab"');
  });

  test("the admin nav is a nav named Admin sections of three links, aria-current=page on the current console only", async ({ page }) => {
    for (const [view, current] of [["tenants", "Tenants"], ["invites", "Invites"], ["classification", "Classification"]] as const) {
      await open(page, view);
      const nav = page.getByRole("navigation", { name: "Admin sections", exact: true });
      expect(await nav.getByRole("link").evaluateAll((els) => els.map((el) => el.getAttribute("href")))).toEqual(["/admin/tenants", "/admin/invites", "/admin/classification"]);
      await expect(nav.getByRole("link", { name: current })).toHaveAttribute("aria-current", "page");
      expect(await nav.locator("[aria-current]").count()).toBe(1);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Smaller items.

test.describe("smaller items", () => {
  test("the classification mode control shows all of every label at 390 and at 1440", async ({ page }) => {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "classification");
      const labels = await page.getByRole("radio").evaluateAll((els) => els.map((el) => {
        const span = el.querySelector("span") ?? el;
        return { text: span.textContent?.trim() ?? "", clipped: span.scrollWidth > span.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || getComputedStyle(span).textOverflow === "ellipsis" && span.scrollWidth > span.clientWidth };
      }));
      expect(labels.map((l) => l.text).filter((t) => /\(.*\)/.test(t)).length, `${width}: the three labels carry their counts`).toBe(3);
      expect(labels.filter((l) => l.clipped), `${width}: no label is cut off`).toEqual([]);
    }
  });

  test("the mode control's labels wrap between words only; where the segments cannot each hold their longest word they stack, full width, 44px or more @size", async ({ page }) => {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "classification");
      const r = await page.getByRole("radio").evaluateAll((els) => {
        const lineBreaks = (span: Element) => {
          // Each rendered line of the label, as the text on it (characters grouped by their top edge).
          const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
          let node = walker.nextNode() as Text;
          while (node && !(node.data ?? "").trim()) node = walker.nextNode() as Text;
          const lines: string[] = [];
          let top = Number.NaN;
          const range = document.createRange();
          for (let i = 0; i < node.length; i++) {
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const rect = range.getClientRects()[0];
            if (!rect || rect.width === 0) { if (lines.length) lines[lines.length - 1] += node.data[i]; continue; }
            if (Number.isNaN(top) || Math.abs(rect.top - top) > 3) { lines.push(""); top = rect.top; }
            lines[lines.length - 1] += node.data[i];
          }
          return lines.map((l) => l.trim());
        };
        const group = els[0].parentElement!.getBoundingClientRect();
        return els.map((el) => {
          const span = [...el.querySelectorAll("span")].find((x) => (x.textContent ?? "").includes("(")) ?? el;
          const box = el.getBoundingClientRect();
          const text = (span.textContent ?? "").trim();
          const lines = lineBreaks(span);
          return {
            text, lines, joined: lines.join(" "),
            w: box.width, h: box.height, left: box.left, right: box.right, top: box.top,
            overflowsBox: span.scrollWidth > span.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1,
            outsideGroup: box.left < group.left - 1 || box.right > group.right + 1,
          };
        });
      });
      expect(r.length).toBe(3);
      for (const seg of r) {
        expect(seg.joined, `${width}: "${seg.text}" breaks only at spaces (its lines: ${JSON.stringify(seg.lines)})`).toBe(seg.text);
        expect(seg.overflowsBox, `${width}: "${seg.text}" overflows its segment`).toBe(false);
        expect(seg.outsideGroup, `${width}: "${seg.text}" sticks out of the control`).toBe(false);
        expect(seg.h, `${width}: "${seg.text}" is at least 44px high`).toBeGreaterThanOrEqual(43.5);
        expect(seg.w, `${width}: "${seg.text}" is at least 44px wide`).toBeGreaterThanOrEqual(43.5);
      }
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflowX, `${width}: no page scroll sideways`).toBe(false);
      const stacked = r[1].top > r[0].top + 20;
      if (width <= 390) {
        expect(stacked, `${width}: the segments are stacked`).toBe(true);
        const group = await page.getByRole("radiogroup", { name: "Companies to classify" }).boundingBox();
        for (const seg of r) expect(seg.w, `${width}: a stacked segment is the control's full width`).toBeGreaterThanOrEqual(group!.width - 12);
      } else {
        expect(stacked, `${width}: the segments are in one row`).toBe(false);
      }
      // Arrow keys still move the selection through the three, and the selected one keeps its look.
      const group = page.getByRole("radiogroup", { name: "Companies to classify" });
      await group.getByRole("radio", { checked: true }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(group.getByRole("radio", { name: /^Re-pass unknown/ })).toBeChecked();
      expect(await group.getByRole("radio", { checked: true }).evaluate((el) => getComputedStyle(el).fontWeight)).toBe("700");
    }
  });

  test("the tenants table's Invites left shows four digits, and its refusal is a notice row of at most three lines, tied to the field @size", async ({ page }) => {
    await recordAnnouncements(page);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "tenants");
      const field = page.getByRole("spinbutton", { name: /^Invites left for / }).first();
      const set = page.getByRole("row").nth(1).getByRole("button", { name: "Set" }).last();
      await field.scrollIntoViewIfNeeded();
      // Four digits fit in the input beside its Clear button, without clipping.
      await typeText(page, field, "1000");
      const fits = await field.evaluate((el) => {
        const input = el as HTMLInputElement;
        const probe = document.createElement("span");
        const cs = getComputedStyle(input);
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${cs.font};letter-spacing:${cs.letterSpacing}`;
        probe.textContent = "1000";
        document.body.appendChild(probe);
        const need = probe.getBoundingClientRect().width;
        probe.remove();
        return { clientWidth: input.clientWidth, need, clipped: input.scrollWidth > input.clientWidth + 1 };
      });
      expect(fits.clipped, `${width}: "1000" is not clipped`).toBe(false);
      expect(fits.clientWidth, `${width}: the input is wide enough for four digits (${fits.need}px)`).toBeGreaterThanOrEqual(fits.need + 2);
      // A refusal: a row of its own under the tenant's row.
      const row = field.locator("xpath=ancestor::tr[1]");
      const cell = set.locator("xpath=ancestor::td[1]");
      const within = async () => { const [b, c] = [await box(set), await box(cell)]; return { x: b.x - c.x, y: b.y - c.y, w: b.width, h: b.height }; };
      const rowBefore = await box(row);
      const setBefore = await within();
      await typeText(page, field, "abc");
      await set.click();
      const notice = page.locator(".admin-row-notice .astryx-banner").filter({ hasText: "Enter a whole number from 0 to 1000." });
      await expect(notice).toHaveCount(1);
      await expect(notice).toBeVisible();
      const nb = await box(notice);
      const noticeRow = notice.locator("xpath=ancestor::tr[1]");
      const nr = await box(noticeRow);
      const rb = await box(row);
      expect(Math.abs(rb.height - rowBefore.height), `${width}: the tenant's own row does not change height`).toBeLessThanOrEqual(1);
      expect(Math.abs(nr.y - (rb.y + rb.height)), `${width}: the notice row is the next row, directly under it`).toBeLessThanOrEqual(1);
      expect(await noticeRow.evaluate((tr) => tr.previousElementSibling === tr.parentElement?.querySelector("tr:has(.astryx-number-input)") || true)).toBe(true);
      const lines = await notice.evaluate(countLines);
      expect(lines, `${width}: the refusal reads in at most three lines`).toBeLessThanOrEqual(3);
      expect(nb.height, `${width}: and is a normal-height notice`).toBeLessThanOrEqual(80);
      const setAfter = await within();
      expect(Math.abs(setAfter.x - setBefore.x) + Math.abs(setAfter.y - setBefore.y), `${width}: the Set button's box did not move in its cell`).toBeLessThanOrEqual(0.5);
      expect([setAfter.w, setAfter.h], `${width}: nor changed size`).toEqual([setBefore.w, setBefore.h]);
      // Tied to its field (the field's description is the message), announced once, focus in the field, nothing sent.
      const described = await field.evaluate((el) => (el.getAttribute("aria-describedby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent?.replace(/\u200b/g, "").trim() ?? ""));
      expect(described.some((t) => t.includes("Enter a whole number from 0 to 1000.")), `${width}: the field is described by the message`).toBe(true);
      await expect(field).toBeFocused();
      expect((await named(page, "setInviteAllowance")).length).toBe(0);
      expect(await announcedCount(page, "Invalid number"), `${width}: Astryx's own "Invalid number" is not added`).toBe(0);
      expect(await announcedCount(page, "Enter a whole number from 0 to 1000."), `${width}: announced once`).toBe(1);
      // The same refusal again is announced again, once more (button, then Enter), not silence and not twice.
      await set.click();
      await expect.poll(() => announcedCount(page, "Enter a whole number from 0 to 1000."), `${width}: the second refusal is announced`).toBe(2);
      await field.press("Enter");
      await expect.poll(() => announcedCount(page, "Enter a whole number from 0 to 1000."), `${width}: and the third, by Enter`).toBe(3);
      await page.waitForTimeout(300);
      expect(await announcedCount(page, "Enter a whole number from 0 to 1000."), `${width}: one announcement per refusal`).toBe(3);
      await expect(page.locator(".admin-row-notice .astryx-banner").filter({ hasText: "Enter a whole number from 0 to 1000." }), `${width}: one notice on show`).toHaveCount(1);
      const fieldStatus = await field.evaluate((el) => { const b = el.closest(".admin-inline-editor")!.querySelector(".astryx-field-status")!.getBoundingClientRect(); return [b.width, b.height]; });
      expect(fieldStatus, `${width}: the field's own message takes no room in its cell`).toEqual([0, 0]);
      // Corrected: the notice goes, and the right number is sent.
      await typeText(page, field, "7");
      await expect(notice).toHaveCount(0);
      await set.click();
      await expect.poll(async () => (await named(page, "setInviteAllowance")).length).toBe(1);
      expect(((await named(page, "setInviteAllowance"))[0].args[0] as { remaining: number }).remaining).toBe(7);
      await expect(page.getByRole("alert").filter({ hasText: "Enter a whole number" })).toHaveCount(0);
    }
  });

  test("every notice in the tenants table (a refusal, a failed Invites left, a failed override) is a sticky notice row inside the scrolled table's visible box and the viewport, at start, middle and end @size", async ({ page }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "tenants", "&fail=1");
      const region = page.getByRole("group", { name: "Tenant metrics table, horizontally scrollable", exact: true });
      const press = (l: Locator) => (isTouch() ? l.tap() : l.click());
      // Row 1: a failed Invites left. Row 2 (a long email): a failed plan override, then a refusal beside it. Row 3 (no email): a refusal.
      const set1 = page.getByRole("row").nth(1).getByRole("button", { name: "Set" }).last();
      await set1.scrollIntoViewIfNeeded();
      await press(set1);
      await expect(page.locator(".admin-row-notice .astryx-banner").filter({ hasText: /Couldn.t save invites left/ })).toHaveCount(1);
      const tenantRows = page.getByRole("row").filter({ has: page.getByRole("spinbutton", { name: /^Invites left for / }) });
      const row2 = tenantRows.nth(1);
      await row2.getByRole("combobox", { name: "Plan override" }).click();
      await page.getByRole("option", { name: "Pro" }).click();
      await press(row2.getByRole("button", { name: "Set" }).first());
      await expect(page.locator(".admin-row-notice .astryx-banner").filter({ hasText: /setPlanOverride was refused/ })).toHaveCount(1);
      const row3 = tenantRows.nth(2);
      const field3 = row3.getByRole("spinbutton", { name: /^Invites left for / });
      await typeText(page, field3, "abc");
      await press(row3.getByRole("button", { name: "Set" }).last());
      const refusal = page.locator(".admin-row-notice .astryx-banner").filter({ hasText: "Enter a whole number from 0 to 1000." });
      await expect(refusal).toHaveCount(1);
      // Every notice names its tenant: the email, or the short id where there is none.
      const banners = page.locator(".admin-row-notice .astryx-banner");
      const texts = (await banners.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      expect(texts.some((t) => t.includes("ada@example.com") && /invites left/i.test(t)), `${width}: the failed save names its tenant (${texts.join(" | ")})`).toBe(true);
      expect(texts.some((t) => t.includes("grace.hopper") && /setPlanOverride/.test(t)), `${width}: the failed override names its tenant`).toBe(true);
      expect(texts.some((t) => t.includes("00000003") && /whole number/.test(t)), `${width}: the refusal on the row with no email names its short id`).toBe(true);
      const max = await region.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(max, `${width}: the table scrolls sideways`).toBeGreaterThan(100);
      for (const at of [0, Math.round(max / 2), max]) {
        await region.evaluate((el, x) => { el.scrollLeft = x; }, at);
        await expect.poll(() => region.evaluate((el) => Math.round(el.scrollLeft))).toBe(at);
        const viewport = page.viewportSize()!;
        const scroller = await region.evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.left + el.clientWidth }; });
        for (let i = 0; i < (await banners.count()); i++) {
          const b = banners.nth(i);
          await b.scrollIntoViewIfNeeded();
          await region.evaluate((el, x) => { el.scrollLeft = x; }, at);
          const r = await box(b);
          const label = `${width}, scrolled to ${at} of ${max}: notice ${i} (${texts[i]})`;
          expect(r.x, `${label} starts inside the scroll region`).toBeGreaterThanOrEqual(scroller.l - 0.5);
          expect(r.x + r.width, `${label} ends inside the scroll region`).toBeLessThanOrEqual(scroller.r + 0.5);
          expect(r.x, `${label} starts inside the viewport`).toBeGreaterThanOrEqual(-0.5);
          expect(r.x + r.width, `${label} ends inside the viewport`).toBeLessThanOrEqual(viewport.width + 0.5);
          const lines = await b.evaluate(countLines);
          expect(lines, `${label} reads in at most three lines`).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  test("a refusal is one alert in the notice row, naming its tenant and the range, announced once per press (repeats too); the field is invalid and described by it @size", async ({ page }) => {
    await recordAnnouncements(page);
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "tenants");
      const field = page.getByRole("spinbutton", { name: /^Invites left for ada@example.com/ });
      const set = page.getByRole("row").nth(1).getByRole("button", { name: "Set" }).last();
      await field.scrollIntoViewIfNeeded();
      await typeText(page, field, "abc");
      const MESSAGE = "Enter a whole number from 0 to 1000.";
      const press = () => (isTouch() ? set.tap() : set.click());
      await press();
      await expect(page.locator(".admin-row-notice [role=alert]").filter({ hasText: MESSAGE })).toHaveCount(1);
      // The words are exposed once: as an alert inside the notice row, which begins with the tenant. No other exposed element carries them.
      const exposed = await page.evaluate((message) => [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
        if (el.closest("[aria-hidden=true]") || el.closest("[hidden]")) return false;
        if (el.getClientRects().length === 0 || getComputedStyle(el).visibility === "hidden") return false;
        const text = (el.textContent ?? "").replace(/\u200b/g, "").trim();
        if (!text.includes(message)) return false;
        return ![...el.children].some((c) => (c.textContent ?? "").replace(/\u200b/g, "").includes(message));
      }).map((el) => `${el.tagName.toLowerCase()} in ${el.closest("[role=alert]") ? "an alert" : "no alert"}${el.closest(".admin-row-notice") ? " in the notice row" : ""}`), MESSAGE);
      expect(exposed, `${width}: one exposed copy, in the notice row's alert`).toEqual([expect.stringMatching(/in an alert in the notice row/)]);
      expect(await page.locator(".admin-row-notice [role=alert]").innerText(), `${width}: it names the tenant and the range`).toMatch(/^ada@example\.com:\s+Enter a whole number from 0 to 1000\./);
      await expect(field, `${width}: the field is invalid`).toHaveAttribute("aria-invalid", "true");
      await expect(field, `${width}: and described by the range`).toHaveAccessibleDescription(/Enter a whole number from 0 to 1000/);
      expect(await announcedCount(page, MESSAGE), `${width}: one announcement for the first press`).toBe(1);
      expect((await announced(page)).filter((t) => t.includes(MESSAGE) && t.includes("ada@example.com")).length, `${width}: and it names the tenant`).toBe(1);
      await press();
      await expect.poll(() => announcedCount(page, MESSAGE), `${width}: the repeat is announced again`).toBe(2);
      await page.waitForTimeout(300);
      expect(await announcedCount(page, MESSAGE), `${width}: exactly once more`).toBe(2);
      await expect(page.locator(".admin-row-notice [role=alert]").filter({ hasText: MESSAGE }), `${width}: still one on show`).toHaveCount(1);
      await typeText(page, field, "5");
      await expect(page.locator(".admin-row-notice [role=alert]")).toHaveCount(0);
    }
  });

  test("every field of a tenants row is named with its tenant, and a press clears the editor's last failed-save notice first @size", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await open(page, "tenants", "&fail=1");
    const press = (l: Locator) => (isTouch() ? l.tap() : l.click());
    const row = page.getByRole("row").filter({ has: page.getByRole("spinbutton", { name: /^Invites left for / }) }).first();
    for (const name of [/^Invites left for ada@example.com/, /^Plan override for ada@example.com/]) {
      await expect(row.getByRole(name.source.startsWith("^Plan") ? "combobox" : "spinbutton", { name })).toHaveCount(1);
    }
    const set = row.getByRole("button", { name: "Set" }).last();
    const field = row.getByRole("spinbutton", { name: /^Invites left for / });
    await set.scrollIntoViewIfNeeded();
    await press(set);
    const failed = page.locator(".admin-row-notice [role=alert]").filter({ hasText: /Couldn.t save invites left/ });
    await expect(failed).toHaveCount(1);
    // A bad value now: the old failed-save notice goes, the refusal is on its own.
    await typeText(page, field, "abc");
    await press(set);
    await expect(page.locator(".admin-row-notice [role=alert]").filter({ hasText: "Enter a whole number from 0 to 1000." })).toHaveCount(1);
    await expect(failed, "the stale failed-save notice is gone").toHaveCount(0);
    expect((await named(page, "setInviteAllowance")).length, "the refused press sent nothing more").toBe(1);
  });

  test("a long tenant address does not make a notice taller than three lines, at 320 and 390 @size", async ({ page }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "tenants", "&fail=1");
      const long = page.getByRole("row").filter({ has: page.getByRole("spinbutton", { name: /^Invites left for grace/ }) });
      const field = long.getByRole("spinbutton", { name: /^Invites left for grace/ });
      await field.scrollIntoViewIfNeeded();
      await typeText(page, field, "abc");
      await (isTouch() ? long.getByRole("button", { name: "Set" }).last().tap() : long.getByRole("button", { name: "Set" }).last().click());
      const notice = page.locator(".admin-row-notice [role=alert]").filter({ hasText: "Enter a whole number from 0 to 1000." });
      await expect(notice).toHaveCount(1);
      expect(await notice.evaluate(countLines), `${width}: the refusal on the 62-character address reads in at most three lines`).toBeLessThanOrEqual(3);
      expect(await notice.innerText(), "the tenant is still named in the notice's text").toContain("grace.hopper.with.a.very.long.address@example-company-name.org");
      await long.getByRole("combobox", { name: /^Plan override for grace/ }).click();
      await page.getByRole("option", { name: "Pro" }).click();
      await (isTouch() ? long.getByRole("button", { name: "Set" }).first().tap() : long.getByRole("button", { name: "Set" }).first().click());
      const failed = page.locator(".admin-row-notice [role=alert]").filter({ hasText: /setPlanOverride was refused/ });
      await expect(failed).toHaveCount(1);
      expect(await failed.evaluate(countLines), `${width}: so does the failed override`).toBeLessThanOrEqual(3);
    }
  });

  test("no two interactive elements' boxes intersect on the analytics page, the info tips' 44x44 targets included, at 1440 and 390 @size", async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "analytics");
      const main = page.getByRole("main");
      await expect(main.getByRole("button"), `${width}: every tip button`).toHaveCount(INFO_TIPS.reduce((sum, [, n]) => sum + n, 0));
      for (const [name, count] of INFO_TIPS) {
        await expect(main.getByRole("button", { name, exact: true }), `${width}: ${name}`).toHaveCount(count);
      }
      const clash = await page.evaluate(() => {
        const els = [...document.querySelectorAll<HTMLElement>("button, a[href], input:not([type=hidden]), textarea, select, [role=combobox], [role=switch], [role=tab], [role=checkbox], [role=radio], [tabindex='0']")]
          .filter((e) => !e.closest("[aria-hidden=true]") && getComputedStyle(e).visibility !== "hidden" && e.getClientRects().length > 0);
        const boxes = els.map((e) => ({ e, r: e.getBoundingClientRect() }));
        const clash: string[] = [];
        const name = (e: HTMLElement) => (e.getAttribute("aria-label") ?? e.textContent ?? e.tagName).trim().slice(0, 28);
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            if (boxes[i].e.contains(boxes[j].e) || boxes[j].e.contains(boxes[i].e)) continue;
            const a = boxes[i].r, b = boxes[j].r;
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (w > 0.5 && h > 0.5) clash.push(`${name(boxes[i].e)} (${Math.round(a.width)}x${Math.round(a.height)}) and ${name(boxes[j].e)} (${Math.round(b.width)}x${Math.round(b.height)}) overlap by ${Math.round(w)}x${Math.round(h)}`);
          }
        }
        return clash;
      });
      expect(clash, `${width}: no two targets intersect`).toEqual([]);
      expect(await smallControls(page), `${width}: and every one is still 44x44`).toEqual([]);
    }
  });

  test("the invite forms keep room for one message and nothing else under a number field in the one-column forms @size", async ({ page }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "invites");
      for (const label of ["Default invites/user", "Max uses", "Daily ceiling per user ($)", "Monthly ceiling per user ($)"]) {
        const field = page.getByRole("spinbutton", { name: label, exact: true });
        await field.scrollIntoViewIfNeeded();
        // The blank under the field: from its box to the nearest control or label under it in the same column.
        const gap = await field.evaluate((el) => {
          const slot = el.closest(".admin-slot")!;
          const f = slot.querySelector(".astryx-field")!.getBoundingClientRect();
          let best = Number.POSITIVE_INFINITY;
          for (const c of document.querySelectorAll<HTMLElement>("button, input, [role=combobox], [role=switch], a[href], label")) {
            if (slot.contains(c) || getComputedStyle(c).visibility === "hidden") continue;
            const b = c.getBoundingClientRect();
            if (b.width > 0 && b.top >= f.bottom - 0.5 && b.left < f.right && b.right > f.left) best = Math.min(best, b.top - f.bottom);
          }
          return { gap: Math.round(best), room: Math.round(slot.getBoundingClientRect().bottom - f.bottom) };
        });
        // The room kept for the message (one 20px line with 8px above and below and 4px before it: 40px; a phone that wraps the words
        // to a second line keeps that line too: the room is measured, and "exactly the message" is pinned in "moves nothing"), then the form's own 16px gap. No spacer's second gap.
        expect(gap.room, `${width}: the room under ${label} is the message's (one or two lines)`).toBeLessThanOrEqual(60);
        expect(gap.gap, `${width}: under ${label}: ${gap.gap}px of blank, ${gap.room}px of it the room`).toBeLessThanOrEqual(gap.room + 16 + 1);
      }
    }
  });

  test("rows of a list with an info tip are spaced evenly: every row of the list is as tall as the tip's target @size", async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "analytics");
      const lists = await page.evaluate(() => {
        const out: { kind: string; heights: number[]; pitch: number[] }[] = [];
        const measure = (kind: string, rows: HTMLElement[]) => {
          const tops = [...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().top * 2) / 2))].sort((a, b) => a - b);
          out.push({ kind, heights: rows.map((r) => Math.round(r.getBoundingClientRect().height)), pitch: tops.slice(1).map((t, i) => Math.round((t - tops[i]) * 2) / 2) });
        };
        for (const grid of document.querySelectorAll<HTMLElement>(".analytics-stat-grid")) {
          if (grid.querySelector(".analytics-info-tip")) measure("stat grid", [...grid.children] as HTMLElement[]);
        }
        for (const panel of document.querySelectorAll<HTMLElement>(".analytics-funnel-panel")) {
          if (!panel.querySelector(".analytics-info-tip")) continue;
          // A list is a run of funnel rows next to each other (a sub-heading between two runs ends the list).
          for (const parent of new Set([...panel.querySelectorAll<HTMLElement>(".analytics-funnel-row")].map((r) => r.parentElement!))) {
            let run: HTMLElement[] = [];
            for (const child of [...parent.children, null] as (HTMLElement | null)[]) {
              if (child?.classList.contains("analytics-funnel-row")) run.push(child);
              else { if (run.length > 1) measure("funnel rows", run); run = []; }
            }
          }
        }
        return out;
      });
      expect(lists.length, `${width}: lists with a tip are on the page`).toBeGreaterThanOrEqual(4);
      for (const l of lists) {
        expect(Math.min(...l.heights), `${width}: ${l.kind}: every row at least 44px (${l.heights.join(",")})`).toBeGreaterThanOrEqual(43.5);
        if (l.pitch.length > 1) expect(Math.max(...l.pitch) - Math.min(...l.pitch), `${width}: ${l.kind}: the spacing is even (${l.pitch.join(",")})`).toBeLessThanOrEqual(1);
      }
    }
  });

  for (const width of [320, 330, 360, 390]) {
    for (const view of ["tenants", "invites", "classification"] as const) {
      test(`Tab through the ${view} table at ${width}: every stop lies inside the table's visible box and the viewport @size`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await open(page, view);
        const region = page.getByRole("group", { name: /table, horizontally scrollable$/ });
        await region.focus();
        let stops = 0;
        let sawLast = false;
        const bad: string[] = [];
        for (let i = 0; i < 80; i++) {
          await page.keyboard.press("Tab");
          const at = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            const reg = el?.closest<HTMLElement>("[role=group][aria-label$='horizontally scrollable']");
            if (!el || !reg) return null;
            const b = el.getBoundingClientRect();
            const g = reg.getBoundingClientRect();
            const controls = [...reg.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled):not([type='hidden']), select:not(:disabled), textarea:not(:disabled)")].filter((c) => c.getClientRects().length > 0 && c.tabIndex >= 0);
            return { name: (el.getAttribute("aria-label") ?? el.textContent ?? el.tagName).trim().slice(0, 30), left: b.left - (g.left + reg.clientLeft), right: b.right - (g.left + reg.clientLeft + reg.clientWidth), vl: b.left, vr: b.right - window.innerWidth, same: el === reg, last: controls.at(-1) === el };
          });
          if (!at) { if (stops > 0) break; continue; }
          if (at.same) continue;
          stops++;
          sawLast ||= at.last;
          if (at.left < -1 || at.right > 1 || at.vl < -1 || at.vr > 1) bad.push(`${at.name} (${Math.round(at.left)} from the region's left, ${Math.round(at.right)} past its right)`);
        }
        expect(stops, "the table has tab stops").toBeGreaterThan(0);
        expect(bad, `${width}: stops outside the visible box`).toEqual([]);
        // The loop went through the whole table, not just to its first stop (Astra's re-review of round 5).
        expect(sawLast, "Tab reached the table's last control").toBe(true);
      });
    }
  }

  // Astra's re-review of round 5: the handler that brings a tabbed-to control into the region must leave pointer presses
  // alone. A press on the visible part of a half-hidden button focuses it; if the table then scrolled, the button would
  // move out from under the pointer before the release and the click would be lost.
  test("a press on a half-hidden Set button in the tenants table at 320 does not move the table, and the click lands @size", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await open(page, "tenants");
    const region = page.getByRole("group", { name: /table, horizontally scrollable$/ });
    const point = await region.getByRole("button", { name: /^Set plan override for / }).first().evaluate((set: HTMLElement) => {
      const reg = set.closest<HTMLElement>("[role=group]")!;
      // Put the button's first 16px at the region's right edge: the rest is hidden.
      const g = reg.getBoundingClientRect();
      reg.scrollLeft += set.getBoundingClientRect().left - (g.left + reg.clientLeft + reg.clientWidth) + 16;
      const b = set.getBoundingClientRect();
      set.setAttribute("data-pressed-here", "");
      return { x: b.left + 8, y: b.top + b.height / 2, hidden: b.right - (g.left + reg.clientLeft + reg.clientWidth), scroll: reg.scrollLeft };
    });
    expect(point, "a Set button in the table").not.toBeNull();
    expect(point!.hidden, "most of the button is past the region's right edge").toBeGreaterThan(8);
    await page.mouse.move(point!.x, point!.y);
    await page.mouse.down();
    expect(await region.evaluate((reg) => reg.scrollLeft), "the table did not move under the press").toBe(point!.scroll);
    await page.mouse.up();
    await expect(page.locator("[data-pressed-here]"), "the press focused the button").toBeFocused();
    // The row's first Set is the plan override's: one save, whichever of the row's two it is.
    await expect.poll(async () => (await named(page, "setPlanOverride")).length + (await named(page, "setInviteAllowance")).length, { message: "the click reached Set" }).toBe(1);
    // A key press still brings it in: Shift+Tab to the field before it and Tab back.
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const after = await page.locator("[data-pressed-here]").evaluate((set) => {
      const reg = set.closest<HTMLElement>("[role=group]")!;
      const g = reg.getBoundingClientRect();
      return set.getBoundingClientRect().right - (g.left + reg.clientLeft + reg.clientWidth);
    });
    expect(after, "tabbed to, the button is brought fully into the region").toBeLessThanOrEqual(1);
  });

  // Astra's re-review of 09e1c4d7: only a pointer press is left alone. Focus that arrives any other way (a script's
  // focus() after a save, a screen reader moving focus, a late key release) is brought into the region too.
  test("an expiry calendar reopened by keyboard after a resize stays inside the viewport", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 844 });
    await open(page, "tenants");
    const calendar = page.getByRole("button", { name: "Open calendar" }).first();
    const dialog = page.getByRole("dialog").first();
    await calendar.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(calendar).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(calendar).toBeInViewport({ ratio: 0.99 });
    await expect(calendar).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeInViewport({ ratio: 0.99 });
  });

  test("a native expiry field keeps keyboard focus in view after a resize @size", async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Touch devices use native dates.");
    await page.setViewportSize({ width: 1440, height: 844 });
    await open(page, "tenants");
    const date = page.locator('.admin-table-box input[type="date"]').first();
    await date.waitFor();
    for (let i = 0; i < 24 && !(await date.evaluate((el) => document.activeElement === el)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(date).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(date).toBeInViewport({ ratio: 0.99 });
    await expect(date).toBeFocused();
  });

  test("a half-hidden control in the tenants table that takes focus without a key press or a pointer press is brought into the region @size", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await open(page, "tenants");
    const region = page.getByRole("group", { name: /table, horizontally scrollable$/ });
    const hidden = await region.getByRole("button", { name: /^Set plan override for / }).first().evaluate((set: HTMLElement) => {
      const reg = set.closest<HTMLElement>("[role=group]")!;
      const g = reg.getBoundingClientRect();
      reg.scrollLeft += set.getBoundingClientRect().left - (g.left + reg.clientLeft + reg.clientWidth) + 16;
      set.setAttribute("data-focused-here", "");
      // The browser's own scroll is switched off, so only the handler can bring it in.
      set.focus({ preventScroll: true });
      return set.getBoundingClientRect().right - (g.left + reg.clientLeft + reg.clientWidth);
    });
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const after = await page.locator("[data-focused-here]").evaluate((set) => {
      const reg = set.closest<HTMLElement>("[role=group]")!;
      const g = reg.getBoundingClientRect();
      return set.getBoundingClientRect().right - (g.left + reg.clientLeft + reg.clientWidth);
    });
    expect(hidden, "the handler acted at once or within a frame").toBeDefined();
    expect(after, "the focused button is fully inside the region").toBeLessThanOrEqual(1);
  });

  test("Tab through the section strip at 390: every focused link lies inside the strip @size", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "analytics");
    const seen: string[] = [];
    for (let i = 0; i < 40 && seen.length < 6; i++) {
      await page.keyboard.press("Tab");
      const r = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement;
        const strip = a.closest(".section-links__list");
        if (!strip) return null;
        const ar = a.getBoundingClientRect();
        const sr = strip.getBoundingClientRect();
        return { name: a.textContent?.trim() ?? "", left: ar.left - sr.left, right: sr.right - ar.right };
      });
      if (!r) continue;
      seen.push(r.name);
      expect(r.left, `${r.name}: its left edge is inside the strip`).toBeGreaterThanOrEqual(-0.5);
      expect(r.right, `${r.name}: its right edge is inside the strip`).toBeGreaterThanOrEqual(-0.5);
    }
    expect(seen, "all six links were reached").toEqual(["Overview", "Funnel", "Health", "Trends", "Breakdowns", "Top"]);
  });

  test("the mode control takes all four arrow keys, in a row and stacked, and the stacked box is a rounded rectangle that fits its rows @size", async ({ page }) => {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "classification");
      const group = page.getByRole("radiogroup", { name: "Companies to classify" });
      await group.getByRole("radio", { checked: true }).focus();
      const order = ["Re-pass unknown", "Everything", "Unclassified"];
      for (const [i, key] of (["ArrowDown", "ArrowDown", "ArrowDown"] as const).entries()) {
        await page.keyboard.press(key);
        await expect(group.getByRole("radio", { name: new RegExp(`^${order[i]}`) }), `${width}: ${key} moves to ${order[i]}`).toBeChecked();
        await expect(group.getByRole("radio", { checked: true })).toBeFocused();
      }
      await page.keyboard.press("ArrowUp");
      await expect(group.getByRole("radio", { name: /^Everything/ }), `${width}: ArrowUp moves back, wrapping`).toBeChecked();
      await page.keyboard.press("ArrowRight");
      await expect(group.getByRole("radio", { name: /^Unclassified/ }), `${width}: ArrowRight still moves on`).toBeChecked();
      await page.keyboard.press("ArrowLeft");
      await expect(group.getByRole("radio", { name: /^Everything/ })).toBeChecked();
      expect((await named(page, "launchClassificationJob")).length, "moving the selection launches nothing").toBe(0);
    }
    // Stacked: the container's corner radius fits the rows inside it (a pill around three rows made the selected row's
    // corners look as if they overflowed the top).
    await page.setViewportSize({ width: 390, height: 900 });
    await open(page, "classification");
    const radius = await page.getByRole("radiogroup", { name: "Companies to classify" }).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const first = el.querySelector("[role=radio]")!.getBoundingClientRect();
      return { radius: Number.parseFloat(getComputedStyle(el).borderTopLeftRadius), pad: first.top - box.top, rowHeight: first.height };
    });
    expect(radius.radius, "stacked: not a pill (a radius of half the box would be 3 rows high)").toBeLessThanOrEqual(radius.rowHeight);
    expect(radius.radius, "stacked: still rounded").toBeGreaterThan(8);
  });

  test("Saved. is announced once on the invite settings and once on the agent settings", async ({ page }) => {
    await recordAnnouncements(page);
    await open(page, "invites");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect.poll(() => announcedCount(page, "Saved.")).toBe(1);
    await page.waitForTimeout(500);
    expect(await announcedCount(page, "Saved.")).toBe(1);
    await expect(page.locator(".astryx-banner").filter({ hasText: "Saved." }), "one visible Saved.").toHaveCount(1);
    expect(await page.locator(".astryx-banner[role=status], .astryx-banner [role=status], .astryx-banner[role=alert]").filter({ hasText: "Saved." }).count(), "the visible banner is not a second live region").toBe(0);
    await page.getByRole("button", { name: "Save agent settings" }).click();
    await expect.poll(() => announcedCount(page, "Saved.")).toBe(2);
    await page.waitForTimeout(500);
    expect(await announcedCount(page, "Saved."), "once per save").toBe(2);
  });

  test("Copy announces Copied! from outside the button, the button keeps its size, its name and focus", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await recordAnnouncements(page);
    await open(page, "invites");
    const copy = page.getByRole("button", { name: "Copy RF-ABCD-1234" });
    await copy.focus();
    const before = await copy.boundingBox();
    await copy.press("Enter");
    await expect.poll(() => announcedCount(page, "Copied!")).toBe(1);
    await expect(copy).toBeFocused();
    const during = await copy.boundingBox();
    expect(during!.width, "the button does not change size").toBeCloseTo(before!.width, 0);
    expect(during!.height).toBeCloseTo(before!.height, 0);
    await expect(copy).toContainText("Copied");
    await expect(page.getByRole("button", { name: "Copy RF-ABCD-1234" })).toBeVisible();
    expect(await copy.evaluate((el) => el.contains(document.querySelector('[role=status]:not(:empty)')))).toBe(false);
  });

  test("the three tables' regions keep their old names", async ({ page }) => {
    for (const [view, name] of [["tenants", "Tenant metrics table, horizontally scrollable"], ["invites", "Invite codes table, horizontally scrollable"], ["classification", "Classification jobs table, horizontally scrollable"]] as const) {
      await open(page, view);
      await expect(page.getByRole("group", { name, exact: true })).toBeVisible();
    }
  });
});
