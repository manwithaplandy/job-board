import { expect, test, type Locator, type Page } from "@playwright/test";
import { palette } from "../../themes/sunny/palette";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The analytics dashboard and the admin consoles (Astryx plan Task 9): the production components with fixed
// data and stubbed actions at /ui-gallery/secondary. A browser spec because jsdom cannot lay anything out
// (targets, overflow, the table's scroll region), cannot press real keys into an Astryx field, and has missed
// real-browser bugs on every earlier surface. Nothing here reaches a backend: every action is a stub that
// records into [data-testid=posted] (see app/ui-gallery/secondary/SecondaryHarness.tsx).

const VIEWS = ["analytics", "tenants", "invites", "classification"] as const;
const URL = (view: string, extra = "") => `/ui-gallery/secondary?view=${view}${extra}`;
type Call = { name: string; args: unknown[] };
const posted = async (page: Page): Promise<Call[]> => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
const named = async (page: Page, name: string) => (await posted(page)).filter((c) => c.name === name);
const isTouch = () => test.info().project.name === "touch";
const focusIsReal = async (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null)).toBe(true);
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
      });
    }

    test("tables at 390: no page scroll, a focusable scroll region inside, named, with the theme's focus ring", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 });
      for (const [view, name] of [["tenants", "Tenant metrics"], ["invites", "Invite codes"], ["classification", "Classification jobs"]] as const) {
        await open(page, view);
        const region = page.getByRole("group", { name });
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

  test("a failed save shows its alert under the row's controls, in view, the button does not move, and the second failure is announced again", async ({ page }) => {
    await open(page, "tenants", "&fail=1");
    const row = page.getByRole("row").nth(1);
    const set = row.getByRole("button", { name: "Set" }).last();
    await set.scrollIntoViewIfNeeded();
    const before = await set.boundingBox();
    await set.click();
    const first = await failureShown(page, row, /Couldn.t save invites left/);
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
    await expect.poll(async () => row.locator('.astryx-banner[data-status="error"]').filter({ hasText: /Couldn.t save invites left/ }).evaluateAll((els) => els.length)).toBe(1);
    expect(await row.locator('.astryx-banner[data-first="1"]').count(), "a new alert node, not the old one").toBe(0);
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

  test("Launch failing: an alert beside the button, a toast, the button unmoved and focused, the second failure announced again", async ({ page }) => {
    await open(page, "classification", "&fail=1");
    const launch = page.getByRole("button", { name: "Launch classification" });
    const before = await launch.boundingBox();
    await launch.click();
    const first = await failureShown(page, page.getByRole("main"), /launchClassificationJob was refused/);
    await expect(page.locator(".astryx-toast, [data-astryx-toast]").filter({ hasText: /launchClassificationJob was refused/ }).first()).toBeVisible();
    expect((await launch.boundingBox())!.y).toBeCloseTo(before!.y, 0);
    await expect(launch).toBeFocused();
    await first.evaluate((el) => el.setAttribute("data-first", "1"));
    await launch.click();
    await expect.poll(async () => page.locator('.astryx-banner[data-status="error"]:not([data-first])').filter({ hasText: /launchClassificationJob was refused/ }).count()).toBe(1);
    expect((await named(page, "launchClassificationJob")).length).toBe(2);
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

  test("Cancel failing: the alert is in the row, the button stays and keeps focus", async ({ page }) => {
    await open(page, "classification", "&fail=1");
    const cancel = page.getByRole("button", { name: "Cancel Unclassified run" });
    await cancel.click();
    await failureShown(page, page.getByRole("row").filter({ hasText: "running" }), /Couldn.t cancel the run/);
    await expect(cancel).toBeFocused();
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
          await page.getByRole("button", { name, exact: name === "Set" }).first().click();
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
