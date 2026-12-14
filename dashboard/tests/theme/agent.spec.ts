import { expect, test, type Frame, type Locator, type Page } from "@playwright/test";
import { AGENT_HARNESS_STATES, APPROVAL_TITLE, LONG_TOKEN } from "../../components/agent/agentPageFixtureStates";
import { KIT_POINTS } from "../../lib/agent/surfaces/v3/galleryDocuments";
import { KIT_CSS } from "../../lib/agent/surfaces/v3/kit";
import { palette } from "../../themes/sunny/palette";
import { openRevisionPreview } from "./liveDocument";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The agent page (Astryx plan Task 10): the production components with fixed threads, messages and workspaces at
// /ui-gallery/agent. A browser spec because jsdom cannot lay anything out (targets, overflow, the panes), cannot press
// real keys into an Astryx field, and cannot see where focus lands when a control goes away. Nothing here reaches a
// backend or a model: the harness's stubs (app/ui-gallery/agent/AgentHarnessStubs.tsx) answer the chat route with a
// streamed fixed reply, the upload route with an attached document, and record each request into
// [data-testid=agent-harness-posted]. ?fail=1 makes a send and an upload fail; ?cutoff=1 cuts a sent turn off.

const URL = (state: string, extra = "") => `/ui-gallery/agent?state=${state}${extra}`;
type Posted = { url: string; body: unknown };
const posted = async (page: Page): Promise<Posted[]> => JSON.parse((await page.getByTestId("agent-harness-posted").textContent()) ?? "[]");
const sends = async (page: Page) => (await posted(page)).filter((p) => p.url === "/api/agent");
const isTouch = () => test.info().project.name === "touch";
const open = (page: Page, state: string, extra = "") => page.goto(URL(state, extra), { waitUntil: "networkidle" });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
/** The fixture's first conversation: the one title too long for the list's column. */
const LONG_THREAD_TITLE = "What are some jobs that would be interesting as a slight career pivot for me, given my platform background?";
/** Where focus is now: never the body or nothing. */
const focusIsReal = (page: Page) => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body);
const focusedName = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return "body";
    return el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 60) ?? el.tagName;
  });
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
const announcedCount = async (page: Page, text: string) =>
  (await page.evaluate(() => (window as unknown as { __announced?: string[] }).__announced ?? [])).filter((t) => t.includes(text)).length;
const rgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const noPageScroll = (page: Page) => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));

/** Controls under 44x44 (a field by its control root; a link inside running text is exempt). */
function smallControls(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const FIELD = ".astryx-text-input, .astryx-number-input, .astryx-text-area, .astryx-selector";
    const sel = `button, a[href], input:not([type=hidden]):not([type=file]), textarea, label.agent-attach__face, [role=combobox], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=slider], ${FIELD}`;
    const seen = new Set<Element>();
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (el.closest("[hidden],[aria-hidden=true],[inert]") || getComputedStyle(el).visibility === "hidden") continue;
      // A link inside running text is exempt.
      if (el.tagName === "A" && el.closest("p, td, th, li, .astryx-text, .astryx-markdown")) continue;
      const root = el.closest(FIELD);
      const target = root && el !== root && el.matches("input, textarea, [role=combobox]") ? root : el;
      if (seen.has(target)) continue;
      seen.add(target);
      if (target.getAttribute("data-testid") === "skip-to-content") continue;
      const r = target.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      // The slider's thumb is its control; Astryx gives its track the 44px row.
      if (target.getAttribute("role") === "slider") continue;
      if (r.width < 43.5 || r.height < 43.5) {
        out.push(`${target.tagName}${typeof target.className === "string" && target.className ? "." + target.className.split(" ")[0] : ""} ${target.getAttribute("aria-label") ?? target.textContent?.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  });
}

/**
 * Console errors of a page, with the one a code view's frame is known to cause set apart. The frame's document carries a
 * CSP with `webrtc 'block'` (lib/agent/surfaces/v3/document.ts: frozen, the kit's security contract), which this
 * Chromium does not know and reports as an error. What is enforced, exactly: that one message text, and nothing else,
 * is let through; at most two matches of it per code view on the page, summed over the whole page (Playwright's
 * ConsoleMessage names no emitting frame, only a location, so it cannot be counted per frame); and every other console
 * error and every page error fails.
 */
const WEBRTC_CSP_ERROR = "Unrecognized Content-Security-Policy directive 'webrtc'.";
function watchConsole(page: Page) {
  const seen = { errors: [] as string[], unknownWebrtc: 0 };
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (m.text() === WEBRTC_CSP_ERROR) seen.unknownWebrtc += 1;
    else seen.errors.push(m.text());
  });
  page.on("pageerror", (e) => seen.errors.push(`pageerror: ${e.message}`));
  return seen;
}
/**
 * The webrtc message needs a code view on the page to come from: at most two per frame (its two policy elements), counted
 * over the whole page. It is a page-wide cap, not a per-frame one: the message does not say which document logged it.
 */
const expectOnlyFrameCspNoise = async (page: Page, seen: { unknownWebrtc: number }) => {
  const frames = await page.locator("iframe[data-sandbox-frame]").count();
  expect(seen.unknownWebrtc, `the unknown-directive message needs a code view to come from (${frames} frames)`).toBeLessThanOrEqual(frames * 2);
};

// The states each layout check runs on: the empty page, every message kind and renderer (long), a reply streaming,
// an approval waiting, a failed turn, and the workspace shown first below 1100px.
const LAYOUT_STATES = ["agent-page-empty", "agent-page-conversation", "agent-page-long", "agent-page-streaming", "agent-page-approval", "agent-page-failed", "agent-page-pane-workspace", "agent-page-workspace-tabs", "agent-page-live-document"] as const;

// ---------------------------------------------------------------------------------------------------------------
// The harness is a SERVER component composed as app/page.tsx is: each state loads cold, in a production build.

test.describe("every state is served by the server-rendered harness without an error", () => {
  for (const state of AGENT_HARNESS_STATES) {
    for (const extra of state === "agent-page-conversation" || state === "agent-page-empty" ? ["", "&fail=1"] : [""]) {
      test(`${state}${extra}: 200, one h1, no error page, no console error`, async ({ page }) => {
        const seen = watchConsole(page);
        const response = await page.goto(URL(state, extra), { waitUntil: "networkidle" });
        expect(response?.status(), "HTTP status").toBe(200);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(page.getByText("Something went wrong")).toHaveCount(0);
        expect(seen.errors, "console errors").toEqual([]);
        await expectOnlyFrameCspNoise(page, seen);
      });
    }
  }
});

for (const mode of ["light", "dark"] as const) {
  test.describe(`${mode}`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    for (const state of LAYOUT_STATES) {
      for (const width of [320, 768, 1440]) {
        test(`${state} at ${width}: one main, one banner, one h1, no horizontal page scroll`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await open(page, state);
          // Carried: the agent frame drew its own main inside the shell's, and the workspace pane a second banner.
          expect(await page.getByRole("main").count(), "main landmarks").toBe(1);
          expect(await page.getByRole("banner").count(), "banner landmarks").toBe(1);
          expect(await page.getByRole("heading", { level: 1 }).count(), "h1s").toBe(1);
          const { sw, cw } = await noPageScroll(page);
          expect(sw, "page scrollWidth").toBeLessThanOrEqual(cw);
        });
      }

      test(`${state}: every interactive element is at least 44x44 @size`, async ({ page }) => {
        if (!isTouch()) await page.setViewportSize({ width: 390, height: 900 });
        await open(page, state);
        expect(await smallControls(page)).toEqual([]);
      });

      test(`${state}: the palette sweep and the reading sweep pass at rest`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, state);
        expect(await offPaletteColours(page, mode === "light" ? 0 : 1)).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.read).toBeGreaterThan(10);
        expect(reading.failures).toEqual([]);
        expect(reading.unassessed, "text over a background-image").toEqual([]);
      });
    }

    test("the sweeps pass with each popup, disclosure and notice open", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const sweeps = async (state: string) => {
        await page.waitForTimeout(450); // a colour transition or a fade has settled
        expect(await offPaletteColours(page, mode === "light" ? 0 : 1), `${state}: palette`).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, `${state}: reading`).toEqual([]);
        expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
      };

      await open(page, "agent-page-conversation");
      await page.getByRole("button", { name: /^Worked through/ }).first().click();
      await sweeps("steps panel open");
      await page.getByRole("button", { name: /^Agent activity/ }).click();
      await sweeps("activity open");
      // A title that is cut is drawn in full in a tooltip; one that fits has none (Task M fix round 1, D9), so the
      // sweep reads the tooltip of the first row, whose title is the long one.
      await page.locator(".agent-threads__item").first().hover();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await expect(page.getByRole("tooltip")).toHaveText(LONG_THREAD_TITLE);
      await sweeps("thread tooltip");
      await page.mouse.move(0, 0);
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await sweeps("sidebar collapsed");
      // Every workspace tab, so each renderer family is swept.
      await open(page, "agent-page-long");
      const tabs = page.getByRole("tab");
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click();
        await sweeps(`workspace tab ${i}`);
      }

      await open(page, "agent-page-failed");
      await expect(page.locator('[data-agent="turn-error"]')).toBeVisible();
      await sweeps("a failed turn");
      await open(page, "agent-page-approval");
      await sweeps("an approval waiting");
      await open(page, "agent-page-workspace-degraded");
      await sweeps("a degraded workspace");
      await open(page, "agent-page-steps-working");
      await sweeps("a turn working");
      await open(page, "agent-page-conversation", "&fail=1");
      await page.locator('input[type="file"]').setInputFiles({ name: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
      await expect(page.getByRole("alert").filter({ hasText: /./ }).first()).toBeVisible();
      await sweeps("a refused upload");
      await composer(page).fill("Which roles fit?");
      await page.keyboard.press("Enter");
      await expect(page.locator('[data-agent="turn-error"]')).toBeVisible();
      await sweeps("a failed send");
    });

    test("the workspace tabs and the pane switch: the unselected one changes on hover, and a focused one shows a ring", async ({ page }) => {
      // Carried: the agent page's tabs and the Chat | Workspace segments used legacy colours, showed no hover change on
      // the unselected segment (seen at 390 on agent-page-workspace-tabs) and no visible focus ring.
      const look = (l: Locator) => l.evaluate((el) => {
        const s = getComputedStyle(el);
        // Astryx paints a hover tint as a one-colour gradient over the fill (background-image).
        return `${s.backgroundColor}|${s.backgroundImage}|${s.color}|${s.borderBottomColor}|${s.boxShadow}`;
      });
      const ring = (l: Locator) => l.evaluate((el) => {
        const s = getComputedStyle(el);
        return (s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none";
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, "agent-page-workspace-tabs");
      const segment = page.locator('[data-agent="pane-switch"]').getByRole("radio", { name: /^Workspace/ });
      const idleSegment = await look(segment);
      await segment.hover();
      await expect.poll(() => look(segment), "the unselected segment changes on hover").not.toBe(idleSegment);
      await page.mouse.move(0, 0);
      await page.keyboard.press("Shift");
      await segment.focus();
      await expect(segment).toBeFocused();
      expect(await ring(page.locator('[data-agent="pane-switch"] :focus-visible')), "a focused segment shows a ring").toBe(true);

      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-workspace-tabs");
      const tab = page.getByRole("tab", { selected: false }).first();
      const idleTab = await look(tab);
      await tab.hover();
      await expect.poll(() => look(tab), "the unselected tab changes on hover").not.toBe(idleTab);
      await page.mouse.move(0, 0);
      await page.keyboard.press("Shift");
      await page.getByRole("tab", { selected: true }).focus();
      expect(await ring(page.locator('[role="tab"]:focus-visible')), "a focused tab shows a ring").toBe(true);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Carried CSS items, each checked where it shows.

test.describe("carried items", () => {
  test("the sidebar footer has one rule above it, drawn in a theme token, and the test-data chip none of its own", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    const rules = await page.locator(".agent-threads__footer").evaluate((footer) => {
      const out: { what: string; color: string }[] = [];
      for (const el of [footer, ...footer.querySelectorAll("*")]) {
        const s = getComputedStyle(el);
        for (const side of ["top", "bottom"] as const) {
          if (s.getPropertyValue(`border-${side}-style`) !== "none" && Number.parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0) {
            out.push({ what: `${el.className || el.tagName} ${side}`, color: s.getPropertyValue(`border-${side}-color`) });
          }
        }
      }
      return out;
    });
    const border = await page.evaluate(() => {
      const el = document.createElement("div");
      el.style.borderTop = "1px solid var(--color-border)";
      document.body.appendChild(el);
      const v = getComputedStyle(el).borderTopColor;
      el.remove();
      return v;
    });
    expect(rules.map((r) => r.what), "one horizontal rule in the footer").toHaveLength(1);
    expect(rules[0].color, "the rule is the theme's border colour").toBe(border);
  });

  test("the memo card's pending proposal shows an accent border from the tokens, and its Approve stays secondary", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-chat-cards");
    const card = page.locator(".workspace-proposal-card").first();
    await card.scrollIntoViewIfNeeded();
    const accent = await page.evaluate(() => {
      const el = document.createElement("div");
      el.style.borderTop = "1px solid var(--color-accent)";
      document.body.appendChild(el);
      const v = getComputedStyle(el).borderTopColor;
      el.remove();
      return v;
    });
    const sides = await card.evaluate((el) => {
      const s = getComputedStyle(el);
      return ["top", "right", "bottom", "left"].map((side) => ({ style: s.getPropertyValue(`border-${side}-style`), color: s.getPropertyValue(`border-${side}-color`) }));
    });
    for (const side of sides) expect(side, "every side is drawn in the accent").toEqual({ style: "solid", color: accent });
    const approve = card.getByRole("button", { name: /^Approve/ });
    await expect(approve).toHaveAttribute("data-variant", "secondary");
  });

  test("the blocks chart draws in the theme's categorical data colours, and no --chart-* variable is left", async ({ page, context, baseURL }) => {
    // Carried: the blocks used the old --chart-* variables; the analytics charts already moved to the categorical ones.
    for (const mode of ["light", "dark"] as const) {
      await context.clearCookies();
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
      await page.emulateMedia({ colorScheme: mode });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/ui-gallery/states/agent-blocks-prep", { waitUntil: "networkidle" });
      // The ranked bar list: each bar a div filled with the series colour.
      const bars = page.getByRole("img", { name: /^Where your applications are/ }).locator('[style*="background"]');
      await expect(bars.first()).toBeVisible();
      const blue = await page.evaluate(() => {
        const el = document.createElement("div");
        el.style.color = "var(--color-data-categorical-blue)";
        document.body.appendChild(el);
        const v = getComputedStyle(el).color;
        el.remove();
        return v;
      });
      expect(blue, `${mode}: the categorical blue resolves to a palette colour`).toBe(rgb((mode === "light" ? palette.data4[0] : palette.data4[1])));
      const fills = await bars.evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).backgroundColor))]);
      expect(fills, `${mode}: every bar is the categorical blue`).toEqual([blue]);
      // No remaining stylesheet may reference a retired chart token.
      const chartRules = await page.evaluate(() =>
        [...document.styleSheets]
          .flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText); } catch { return []; } })
          .filter((t) => t.includes("var(--chart-")),
      );
      expect(chartRules, "no --chart-* variable is used").toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Long content does not widen the page.

test.describe("long content", () => {
  for (const width of [320, 390, 1440]) {
    test(`at ${width}: a 300-character token, a wide table and a long code block stay inside the transcript`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "agent-page-long");
      const transcript = page.locator('[data-agent="transcript"]');
      await expect(transcript.getByText(LONG_TOKEN).first()).toBeAttached();
      const g = await transcript.evaluate((log) => {
        const box = log.getBoundingClientRect();
        const wider = [...log.querySelectorAll<HTMLElement>("article, p, table, pre")].filter((el) => {
          const scroller = el.closest("pre, .astryx-markdown table, [data-markdown-table-scroll]") ?? el;
          if (el.closest("pre") && el.tagName !== "PRE") return false;
          const r = (el.tagName === "TABLE" ? el.parentElement ?? el : scroller).getBoundingClientRect();
          return r.right > box.right + 1 || r.left < box.left - 1;
        }).map((el) => el.tagName);
        const pre = log.querySelector("pre");
        const table = log.querySelector("table");
        return {
          wider,
          pageSw: document.documentElement.scrollWidth,
          pageCw: document.documentElement.clientWidth,
          logSw: log.scrollWidth,
          logCw: log.clientWidth,
          // A code block keeps its lines and scrolls sideways inside its own box (fix round 1, B4): the box fits.
          preFits: pre ? (pre.closest(".agent-markdown__code") ?? pre).getBoundingClientRect().right <= box.right + 1 : null,
          tableFits: table ? table.closest("article")!.getBoundingClientRect().right <= box.right + 1 : null,
        };
      });
      expect(g.pageSw, "the page does not scroll sideways").toBeLessThanOrEqual(g.pageCw);
      expect(g.logSw, "the transcript does not scroll sideways").toBeLessThanOrEqual(g.logCw);
      expect(g.wider, "nothing reaches past the transcript").toEqual([]);
      expect(g.preFits, "the long code block's box stays inside the transcript").toBe(true);
      expect(g.tableFits).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Keyboard and focus.

test.describe("keyboard", () => {
  test("Tab order: the sidebar, then the transcript, then the composer, its attach control and Send; every stop is visible", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    await composer(page).fill("Which roles fit?");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const stops: { name: string; where: string; visible: boolean }[] = [];
    for (let i = 0; i < 90; i++) {
      await page.keyboard.press("Tab");
      stops.push(await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        // Tab past the last stop leaves the document (focus on the body) before it starts again: not a stop.
        if (el === document.body) return { name: "body", where: "outside", visible: true };
        const where = el.closest('nav[aria-label="Conversations"]') ? "sidebar" : el.closest('[data-agent="transcript"]') ? "transcript" : el.closest('[data-agent="composer"]') ? "composer" : el.closest("header") ? "header" : "other";
        const r = (el.matches('input[type="file"]') ? el.closest("label, .agent-attach")! : el).getBoundingClientRect();
        const name = el.tagName === "TEXTAREA" ? "field" : el.matches('input[type="file"]') ? "attach" : (el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? el.tagName);
        return { name, where, visible: r.width > 0 && r.height > 0 && el !== document.body };
      }));
    }
    const first = (where: string) => stops.findIndex((s) => s.where === where);
    expect(first("sidebar"), JSON.stringify(stops.map((s) => `${s.where}:${s.name}`))).toBeGreaterThan(-1);
    expect(first("sidebar")).toBeLessThan(first("transcript"));
    expect(first("transcript")).toBeLessThan(first("composer"));
    const inComposer = stops.filter((s) => s.where === "composer").map((s) => s.name);
    expect(inComposer.slice(0, 3), "the field, then attach, then Send").toEqual(["field", "attach", "Send"]);
    expect(stops.filter((s) => !s.visible), "every stop is on screen").toEqual([]);
  });

  test("the attach control shows a focus ring when its input is focused from the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    await composer(page).focus();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).type)).toBe("file");
    const drawn = await page.locator("label.agent-attach__face").evaluate((el) => {
      const s = getComputedStyle(el);
      return (s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none";
    });
    expect(drawn).toBe(true);
  });

  test("the composer: Shift+Enter adds a line, Enter sends once, the reply streams in, and focus stays in the field", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    const field = composer(page);
    await field.click();
    await page.keyboard.type("First line");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("second line");
    await expect(field).toHaveValue("First line\nsecond line");
    expect(await sends(page), "Shift+Enter sends nothing").toHaveLength(0);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await sends(page)).length).toBe(1);
    const body = JSON.stringify((await sends(page))[0].body);
    expect(body).toContain("First line\\nsecond line");
    await expect(field).toHaveValue("");
    const log = page.locator('[data-agent="transcript"]');
    await expect(log).toHaveAttribute("aria-busy", "true");
    await expect(log.getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
    await expect(log).not.toHaveAttribute("aria-busy", "true");
    expect(await focusIsReal(page)).toBe(true);
    await expect(field).toBeFocused();
    // A second Enter on an empty field sends nothing.
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    expect(await sends(page)).toHaveLength(1);
  });

  for (const entry of ["start page", "empty thread"] as const) {
    for (const action of ["Enter", "Send"] as const) {
      test(`first composer handoff from ${entry} by ${action} keeps the message field focused`, async ({ page }) => {
        await page.setViewportSize(action === "Enter" ? { width: 1440, height: 900 } : { width: 390, height: 844 });
        await open(page, "agent-page-empty", entry === "start page" ? "" : "&t=harness-new-focus");
        await composer(page).pressSequentially("Which roles fit?");
        if (action === "Enter") await composer(page).press("Enter");
        else await page.getByRole("button", { name: "Send" }).click();
        const field = page.locator('[data-agent="dock"]').getByRole("textbox", { name: "Message" });
        await expect(field).toBeVisible();
        await expect(field).toBeFocused({ timeout: 1500 });
        await page.keyboard.type("Next question");
        await expect(page.getByRole("log")).toContainText("Acme fits you best.");
        await expect(field).toHaveValue("Next question");
        await expect(field).toBeFocused();
        expect(await sends(page)).toHaveLength(1);
      });
    }
  }

  test("a comparison requested by URL does not focus the message field", async ({ page }) => {
    await open(page, "agent-page-empty", "&t=harness-new-compare&compare=greenhouse:acme:1,lever:globex:2");
    await expect(page.getByRole("log")).toContainText("Acme fits you best.");
    await expect(composer(page)).not.toBeFocused();
  });

  test("pressing Send keeps focus on a real element while the reply streams and after", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "agent-page-conversation");
    await composer(page).fill("Which roles fit?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect.poll(async () => (await sends(page)).length).toBe(1);
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
    await expect(page.locator('[data-agent="transcript"]').getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
  });

  test("Escape closes a thread link's tooltip and keeps focus; in the composer it keeps the text and the focus", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    // The first row's title is cut, so focus draws it in full (a title that fits has no tooltip: fix round 1, D9).
    const link = page.locator(".agent-threads__item").first();
    await expect(link).toHaveAccessibleName(LONG_THREAD_TITLE);
    await link.focus();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveText(LONG_THREAD_TITLE);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect(link).toBeFocused();
    await composer(page).fill("Draft");
    await composer(page).focus();
    await page.keyboard.press("Escape");
    await expect(composer(page)).toBeFocused();
    await expect(composer(page)).toHaveValue("Draft");
  });

  for (const [label, choice] of [["approve", "Start preparing"], ["reject", "Cancel"]] as const) {
    test(`an approval: ${label} answers once and focus moves to the composer, not the body`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-approval");
      const card = page.getByRole("group", { name: APPROVAL_TITLE });
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: choice }).click();
      await expect.poll(async () => (await sends(page)).length).toBe(1);
      const body = JSON.stringify((await sends(page))[0].body);
      expect(body).toContain(label === "approve" ? '"approved":true' : '"approved":false');
      await expect(card).toHaveCount(0);
      await expect(composer(page)).toBeFocused();
      await page.waitForTimeout(300);
      expect(await sends(page), "answered once").toHaveLength(1);
    });
  }

  test("closing the workspace pane moves focus to Show workspace, and showing it again moves focus into the pane", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-long");
    const pane = page.locator('aside[data-agent="workspace"]');
    await expect(pane).toBeVisible();
    await pane.getByRole("button", { name: "Hide" }).click();
    await expect(pane).toBeHidden();
    const show = page.getByRole("button", { name: "Show workspace" });
    await expect(show).toBeFocused();
    await show.click();
    await expect(pane).toBeVisible();
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
    expect(await page.evaluate(() => !!document.activeElement?.closest('aside[data-agent="workspace"]'))).toBe(true);
  });

  test("switching panes at 390 keeps focus on the switch", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "agent-page-long");
    const sw = page.locator('[data-agent="pane-switch"]');
    await sw.getByRole("radio", { name: /^Workspace/ }).click();
    await expect(page.locator('aside[data-agent="workspace"]')).not.toHaveAttribute("inert", "");
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
    await sw.getByRole("radio", { name: /^Chat/ }).click();
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
  });

  test("switching conversation keeps focus on the conversation's link", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    // In the harness a thread link opens that conversation inside the gallery (fix round 1, A2): a soft navigation.
    const link = page.getByRole("link", { name: "Compare Acme and Globex" });
    await expect(link).toHaveAttribute("href", /^\/ui-gallery\/agent\?/);
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/ui-gallery\/agent\?.*t=/);
    await page.waitForLoadState("networkidle");
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Failures: one inline alert beside the control, announced once, focus kept.

test.describe("failures", () => {
  test("a failed send shows one alert under the transcript, beside the composer, announced once; Retry resends; focus stays real", async ({ page }) => {
    await recordAnnouncements(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation", "&fail=1");
    await composer(page).fill("Which roles fit?");
    await page.keyboard.press("Enter");
    const error = page.locator('[data-agent="turn-error"]');
    await expect(error).toBeVisible();
    await expect(page.locator('[data-agent="turn-error"]')).toHaveCount(1);
    await expect(error.getByRole("alert")).toHaveCount(1);
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
    const text = (await error.getByRole("alert").textContent())!.trim().slice(0, 30);
    await page.waitForTimeout(500);
    expect(await announcedCount(page, text), "announced once").toBe(1);
    // In view, just above the composer.
    const [e, c] = [await error.boundingBox(), await page.locator('[data-agent="composer"]').boundingBox()];
    expect(e!.y + e!.height).toBeLessThanOrEqual(c!.y + 1);
    expect(e!.y + e!.height).toBeLessThanOrEqual(900);
    // No toast for it.
    await expect(page.locator(".astryx-toast")).toHaveCount(0);
    // Retry resends, fails again: still one alert, and focus is not dropped.
    await error.getByRole("button", { name: "Retry" }).click();
    await expect.poll(async () => (await sends(page)).length).toBe(2);
    await expect(page.locator('[data-agent="turn-error"]')).toHaveCount(1);
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
  });

  test("a refused upload shows one alert beside the attach control, announced once, with focus kept", async ({ page }) => {
    await recordAnnouncements(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation", "&fail=1");
    await composer(page).focus();
    await page.keyboard.press("Tab");
    await page.locator('input[type="file"]').setInputFiles({ name: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
    const alert = page.locator('[data-agent="composer"]').getByRole("alert");
    await expect(alert).toHaveCount(1);
    await expect(alert).toBeVisible();
    const text = (await alert.textContent())!.trim().slice(0, 30);
    await page.waitForTimeout(500);
    expect(await announcedCount(page, text), "announced once").toBe(1);
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
    await expect(page.locator(".astryx-toast")).toHaveCount(0);
  });

  test("an upload: the file is sent, then shown attached with a Remove button; Remove takes it off and focus stays real", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    await page.locator('input[type="file"]').setInputFiles({ name: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
    await expect.poll(async () => (await posted(page)).filter((p) => p.url === "/api/agent/upload").length).toBe(1);
    const remove = page.getByRole("button", { name: /Remove.*resume\.pdf/ });
    await expect(remove).toBeVisible();
    await remove.click();
    await expect(remove).toHaveCount(0);
    expect(await focusIsReal(page), await focusedName(page)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// States the harness draws.

test.describe("harness states", () => {
  test("streaming: the reply's text so far and the working row show (the live stream's busy log is checked with the composer)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-streaming");
    await expect(page.locator('[data-agent="transcript"]').getByText("The closest is")).toBeVisible();
    await expect(page.locator('[data-steps="working"]')).toBeVisible();
    await expect(page.locator('[data-steps="working"] [data-steps-part="timer"]')).toHaveText(/\d/);
  });

  test("the long state draws every renderer family in its workspace", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-long");
    const tabs = page.getByRole("tab");
    expect(await tabs.count()).toBe(6);
    for (let i = 0; i < 6; i++) {
      await tabs.nth(i).click();
      await expect(page.getByRole("tabpanel").filter({ visible: true }).locator("[data-workspace-element], [data-view]").first()).toBeVisible();
    }
  });

  test("the conversation list marks the current conversation", async ({ page }) => {
    await open(page, "agent-page-conversation");
    const nav = page.getByRole("navigation", { name: "Conversations" });
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Task 10 fix round 1.

/** The states that have a workspace, so a pane switch below 1100px. */
const WORKSPACE_STATES = [
  "agent-page-live-document",
  "agent-page-steps-done",
  "agent-page-steps-open",
  "agent-page-ask-pending",
  "agent-page-code-chart",
  "agent-page-tradeoff-matrix",
  "agent-page-funnel-diagnostic",
  "agent-page-visual-pivot",
  "agent-page-workspace-one",
  "agent-page-workspace-tabs",
  "agent-page-workspace-updating",
  "agent-page-workspace-degraded",
  "agent-page-workspace-code",
  "agent-page-pane-workspace",
  "agent-page-workspace-long-tabs",
  "agent-page-workspace-legacy",
  "agent-page-long",
] as const;
const HARNESS_REPLY = "Here is what I found: Acme fits you best.";
const setMode = async (page: Page, mode: "light" | "dark") => {
  const url = page.context();
  await url.clearCookies();
  await url.addCookies([{ name: "rolefit-theme", value: mode, url: test.info().project.use.baseURL! }]);
  await page.emulateMedia({ colorScheme: mode });
};
const blockedLog = async (page: Page): Promise<unknown[]> => JSON.parse((await page.getByTestId("agent-harness-blocked").textContent()) ?? "[]");

test.describe("fix round 1: the harness stays inside the gallery (A1, A2)", () => {
  test("A1: a client-side navigation out of the gallery puts the native fetch back, and a stubbed path reaches the network", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __nativeFetch: typeof fetch }).__nativeFetch = window.fetch;
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    expect(await page.evaluate(() => window.fetch !== (window as unknown as { __nativeFetch: typeof fetch }).__nativeFetch), "the stub is in place while the gallery is mounted").toBe(true);
    await page.evaluate(() => {
      (window as unknown as { __sameDocument: boolean }).__sameDocument = true;
    });
    await page.getByRole("link", { name: "Rolefit home" }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/ui-gallery"));
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true), "a client-side navigation: one document").toBe(true);
    expect(await page.evaluate(() => window.fetch === (window as unknown as { __nativeFetch: typeof fetch }).__nativeFetch), "fetch is the native one again").toBe(true);
    const reached: string[] = [];
    await page.route("**/api/agent", async (route) => {
      reached.push(route.request().method());
      await route.fulfill({ status: 204, body: "" });
    });
    await page.evaluate(() => fetch("/api/agent", { method: "POST", body: "{}" }).then(() => undefined, () => undefined));
    expect(reached, "a send outside the gallery reaches the network").toEqual(["POST"]);
  });

  for (const state of AGENT_HARNESS_STATES) {
    test(`A2: ${state}: New conversation, then a send, make no non-GET request and stay under /ui-gallery`, async ({ page }) => {
      const writes: string[] = [];
      page.on("request", (r) => {
        if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${r.url()}${r.headers()["next-action"] ? " (server action)" : ""}`);
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, state);
      await page.getByRole("button", { name: "New conversation" }).click();
      await page.waitForURL(/\/ui-gallery\/agent\?.*t=harness-new-/, { timeout: 10_000 });
      await composer(page).fill("Which roles fit?");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await sends(page)).length).toBe(1);
      await expect(page.locator('[data-agent="transcript"]').getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
      expect(new globalThis.URL(page.url()).pathname, "still in the gallery").toBe("/ui-gallery/agent");
      expect(writes, "no non-GET request left the page").toEqual([]);
      expect(await blockedLog(page), "nothing was refused either").toEqual([]);
    });
  }

  test("A2: the first Send on the empty page opens a gallery conversation that sends it, with no non-GET request", async ({ page }) => {
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${r.url()}${r.headers()["next-action"] ? " (server action)" : ""}`);
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-empty");
    await composer(page).fill("Find me remote roles");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/ui-gallery\/agent\?.*t=harness-new-/, { timeout: 10_000 });
    await expect.poll(async () => (await sends(page)).length).toBe(1);
    expect(JSON.stringify((await sends(page))[0].body)).toContain("Find me remote roles");
    await expect(page.locator('[data-agent="transcript"]').getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
    expect(new globalThis.URL(page.url()).pathname).toBe("/ui-gallery/agent");
    expect(writes).toEqual([]);
    expect(await blockedLog(page)).toEqual([]);
  });

  test("A2: the account menu (Sign out is a form POST, Invite a write) is not in the harness", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    await expect(page.getByRole("button", { name: /account/i })).toHaveCount(0);
    await expect(page.locator('form[action*="signout"]')).toHaveCount(0);
  });
});

/** Where the two panes are against the viewport. */
const paneGeometry = (page: Page) =>
  page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const box = (el: Element | null) => {
      const r = el!.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), inView: r.left >= -1 && r.right <= vw + 1 };
    };
    const chat = document.querySelector('[data-agent="panes"] > [data-agent="chat"]');
    const ws = document.querySelector('[data-agent="panes"] > [data-agent="workspace"]');
    return { chat: box(chat), ws: box(ws), chatInert: chat!.hasAttribute("inert"), wsInert: ws!.hasAttribute("inert") };
  });
/** Whether a tap at the centre of the pane's first button lands on it. */
const takesATap = (page: Page, pane: "chat" | "workspace") =>
  page.evaluate((which) => {
    const root = document.querySelector(`[data-agent="panes"] > [data-agent="${which}"]`)!;
    const controls = [...root.querySelectorAll<HTMLElement>('button, [role="tab"], textarea')].filter((el) => el.getBoundingClientRect().width > 0);
    const lands = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit !== null && (hit === el || el.contains(hit));
    };
    // Any of the pane's controls that a tap at its centre reaches; else the first, brought into view vertically
    // (never sideways: that is the track's) and tried again.
    if (controls.some(lands)) return true;
    if (!controls[0]) return "no control";
    controls[0].scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    return lands(controls[0]);
  }, pane);
/** A swipe across the panes: a touch drag on a touch device, a sideways wheel otherwise. */
async function swipe(page: Page, toward: "workspace" | "chat") {
  const track = await page.locator('[data-agent="panes"]').boundingBox();
  const x = track!.x + track!.width / 2;
  const y = track!.y + Math.min(200, track!.height / 2);
  const dx = (toward === "workspace" ? -1 : 1) * Math.round(track!.width * 0.8);
  if (isTouch()) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.synthesizeScrollGesture", { x, y, xDistance: dx, yDistance: 0, gestureSourceType: "touch", speed: 1200 });
    await cdp.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.wheel(-dx, 0);
  }
}
async function press(page: Page, target: Locator) {
  if (isTouch()) await target.tap();
  else await target.click();
}

test.describe("fix round 1: below 1100px every pane switch reaches its pane (B1)", () => {
  for (const state of WORKSPACE_STATES) {
    for (const width of [390, 768] as const) {
      // At 390 the touch project (a phone) runs it too: @size.
      test(`B1: ${state} at ${width}: tap, swipe and arrow keys each switch panes${width === 390 ? " @size" : ""}`, async ({ page }) => {
        test.skip(width === 768 && isTouch(), "768 is a desktop window");
        if (!isTouch()) await page.setViewportSize({ width, height: 844 });
        await open(page, state);
        const sw = page.locator('[data-agent="pane-switch"]');
        const toWs = sw.getByRole("radio", { name: /^Workspace/ });
        const toChat = sw.getByRole("radio", { name: /^Chat/ });
        await expect(sw).toBeVisible();
        // Tap Workspace: its box is in the viewport, it takes a tap, the chat is inert.
        await press(page, toWs);
        await expect.poll(async () => (await paneGeometry(page)).ws.inView, "the workspace scrolled into view").toBe(true);
        let g = await paneGeometry(page);
        expect(g.chat.inView, "the chat moved out").toBe(false);
        expect(g.chatInert, "the chat is inert").toBe(true);
        expect(g.wsInert, "the workspace is not").toBe(false);
        expect(await takesATap(page, "workspace"), "the workspace takes a tap").toBe(true);
        // Tap Chat: the reverse.
        await press(page, toChat);
        await expect.poll(async () => (await paneGeometry(page)).chat.inView, "the chat scrolled back").toBe(true);
        g = await paneGeometry(page);
        expect(g.ws.inView).toBe(false);
        expect(g.wsInert).toBe(true);
        expect(g.chatInert).toBe(false);
        expect(await takesATap(page, "chat")).toBe(true);
        // A swipe switches panes, and the switch follows.
        await swipe(page, "workspace");
        await expect(toWs, "the switch follows a swipe to the workspace").toBeChecked();
        await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
        expect((await paneGeometry(page)).wsInert).toBe(false);
        await swipe(page, "chat");
        await expect(toChat, "and back").toBeChecked();
        await expect.poll(async () => (await paneGeometry(page)).chat.inView).toBe(true);
        expect((await paneGeometry(page)).chatInert).toBe(false);
        // Arrow keys on the switch: the pane follows and focus stays on the switch.
        await toChat.focus();
        await page.keyboard.press("ArrowRight");
        await expect(toWs).toBeChecked();
        await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
        expect(await page.evaluate(() => !!document.activeElement?.closest('[data-agent="pane-switch"]')), "focus stays on the switch").toBe(true);
        await page.keyboard.press("ArrowLeft");
        await expect(toChat).toBeChecked();
        await expect.poll(async () => (await paneGeometry(page)).chat.inView).toBe(true);
        expect(await page.evaluate(() => !!document.activeElement?.closest('[data-agent="pane-switch"]'))).toBe(true);
      });
    }
  }
});

// Main #87: a reply cut off at its output limit fails its turn and says why, in the failed-turn alert. The harness's
// Task M fix round 1, D2: the transcript stays at its bottom while the reader is there. On real data a reply left
// the transcript short of its bottom (96px after a plain reply, 370px with the last lines under the composer after a
// reply that added a workspace tab): the page scrolled only when a message was created, not when its text arrived
// after that or re-wrapped in the narrower column beside a new workspace. ?grows=1 is that reply: fourteen
// paragraphs ("Point N of 14: …"), one at a time, and a workspace at the turn's end.
test.describe("the transcript follows a reply that grows and opens a workspace", () => {
  const LAST_LINE = "That is the last line of the reply.";
  const transcript = (page: Page) => page.locator('[data-agent="transcript"]');
  const conversation = (page: Page) => page.locator('[data-agent="conversation"]');
  /** How far the transcript is from its bottom, read after a frame has been laid out (not between a commit and its frame). */
  const shortOfBottom = (page: Page) =>
    transcript(page).evaluate(
      (el) => new Promise<number>((done) => requestAnimationFrame(() => setTimeout(() => done(Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)), 0))),
    );
  /** Where the reply's last line is against the composer and the transcript's own box. */
  async function lastLine(page: Page) {
    const [line, dock, log] = [
      await page.getByText(LAST_LINE).last().boundingBox(),
      await page.locator('[data-agent="composer"]').boundingBox(),
      await transcript(page).boundingBox(),
    ];
    if (!line || !dock || !log) throw new Error("the last line, the composer or the transcript has no box");
    return { bottom: Math.round(line.y + line.height), top: Math.round(line.y), composerTop: Math.round(dock.y), logTop: Math.round(log.y), logBottom: Math.round(log.y + log.height) };
  }
  async function expectLastLineInView(page: Page, when: string) {
    await expect.poll(async () => (await lastLine(page)).bottom - (await lastLine(page)).composerTop, `${when}: the last line's bottom edge against the composer's top edge`).toBeLessThanOrEqual(0);
    const at = await lastLine(page);
    expect(at.top, `${when}: the last line is inside the transcript's box, not above it`).toBeGreaterThanOrEqual(at.logTop);
    expect(at.bottom, `${when}: and not below it`).toBeLessThanOrEqual(at.logBottom + 1);
    expect(at.bottom, `${when}: and on screen`).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  async function send(page: Page) {
    await composer(page).fill("Which role fits me best?");
    await composer(page).press("Enter");
    await expect.poll(async () => (await sends(page)).length).toBe(1);
  }

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`at ${viewport.width}px: after the reply finishes and its workspace opens, the last line is above the composer, at once and later`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page, "agent-page-conversation", "&grows=1");
      await expect(conversation(page), "no workspace yet").not.toHaveAttribute("data-workspace-open", "true");
      await send(page);
      // From 900px the transcript is a scroll box of its own from the start: it is at its bottom after each step.
      if (viewport.width >= 900) {
        for (const step of [2, 5, 8, 11, 14]) {
          await expect(transcript(page).getByText(`Point ${step} of 14:`, { exact: false })).toBeVisible({ timeout: 10_000 });
          await expect.poll(() => shortOfBottom(page), `short of the bottom after paragraph ${step}`).toBeLessThanOrEqual(4);
        }
      }
      await expect(transcript(page).getByText(LAST_LINE)).toBeAttached({ timeout: 10_000 });
      await expect(transcript(page)).not.toHaveAttribute("aria-busy", "true");
      // The turn's end reads the workspace: the pane opens (beside the chat from 1100px, behind the switch below).
      await expect(conversation(page)).toHaveAttribute("data-workspace-open", "true");
      await expect(page.locator('[data-agent="workspace"]')).toBeAttached();
      await expectLastLineInView(page, "when the workspace has opened");
      expect(await shortOfBottom(page), "the transcript is at its bottom").toBeLessThanOrEqual(4);
      await page.waitForTimeout(3_000);
      await expectLastLineInView(page, "three seconds later");
      expect(await shortOfBottom(page), "three seconds later").toBeLessThanOrEqual(4);

      if (viewport.width < 1100) {
        // The pane switch: to the workspace and back to the chat.
        const sw = page.locator('[data-agent="pane-switch"]');
        await sw.getByRole("radio", { name: /^Workspace/ }).click();
        await expect(conversation(page)).toHaveAttribute("data-pane", "workspace");
        await page.waitForTimeout(500);
        await sw.getByRole("radio", { name: "Chat" }).click();
        await expect(conversation(page)).toHaveAttribute("data-pane", "chat");
        await page.waitForTimeout(500);
        await expectLastLineInView(page, "back on the chat pane");
      }
      if (viewport.width >= 1100) {
        // Hiding the workspace gives the chat its width back (the same text on fewer lines): still at the bottom.
        await page.locator('[data-agent="workspace"] .agent-ws-hide').click();
        await expect(conversation(page)).not.toHaveAttribute("data-workspace-open", "true");
        await expect.poll(() => shortOfBottom(page), "after the workspace was hidden").toBeLessThanOrEqual(4);
        await expectLastLineInView(page, "after the workspace was hidden");
      }
    });
  }

  test("a reader who scrolled up while the reply grew keeps their place, through the reply's end and the workspace opening", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation", "&grows=1");
    await send(page);
    await expect(transcript(page).getByText("Point 5 of 14:", { exact: false })).toBeVisible({ timeout: 10_000 });
    // The reader goes back up to their own message, with the wheel.
    await transcript(page).hover();
    await page.mouse.wheel(0, -400);
    await expect.poll(() => shortOfBottom(page)).toBeGreaterThan(200);
    const own = transcript(page).getByText("Which role fits me best?");
    await expect(own).toBeInViewport();
    await expect(transcript(page).getByText(LAST_LINE)).toBeAttached({ timeout: 10_000 });
    await expect(conversation(page)).toHaveAttribute("data-workspace-open", "true");
    await page.waitForTimeout(1_000);
    expect(await shortOfBottom(page), "not pulled to the bottom").toBeGreaterThan(200);
    await expect(own, "their own message is still on screen").toBeInViewport();
    // Back at the bottom by their own scroll, the transcript follows again.
    await transcript(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect.poll(() => shortOfBottom(page)).toBeLessThanOrEqual(4);
  });
});

// ?cutoff=1 ends a sent turn's stream after three words with the route's output-limit code.
test.describe("a reply cut off at the output limit", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const width of [390, 1440]) {
      test(`${mode} at ${width}: the turn's alert says so, offers Retry, stays on the palette and inside the page`, async ({ page }) => {
        await setMode(page, mode);
        await page.setViewportSize({ width, height: 844 });
        await open(page, "agent-page-conversation", "&cutoff=1");
        await composer(page).fill("Which roles fit?");
        await page.keyboard.press("Enter");
        const error = page.locator('[data-agent="turn-error"]');
        await expect(error).toBeVisible();
        await expect(error.getByRole("alert")).toHaveText("The reply got too long and was cut off before it finished. Retry, or ask for less at once.");
        await expect(error).toBeInViewport();
        const retry = error.getByRole("button", { name: "Retry" });
        const box = (await retry.boundingBox())!;
        expect(box.height, "Retry is a 44px target").toBeGreaterThanOrEqual(44);
        const { sw, cw } = await noPageScroll(page);
        expect(sw, "no sideways scroll").toBeLessThanOrEqual(cw);
        await page.waitForTimeout(450); // a colour transition or a fade has settled
        expect(await offPaletteColours(page, mode === "light" ? 0 : 1), "palette").toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, "reading").toEqual([]);
        expect(reading.unassessed, "text over a background-image").toEqual([]);
        // Retry sends the question again.
        await retry.click();
        await expect.poll(async () => (await sends(page)).length).toBe(2);
      });
    }
  }
});

test.describe("fix round 1: the chat (B2, B3, B6, B7)", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const width of [320, 390, 768, 1440]) {
      test(`B2: ${mode} at ${width}: after a failed send the alert does not overlap the failed message, and is in view`, async ({ page }) => {
        await setMode(page, mode);
        await page.setViewportSize({ width, height: 844 });
        await open(page, "agent-page-conversation", "&fail=1");
        await composer(page).fill("Which roles fit?");
        await page.keyboard.press("Enter");
        const error = page.locator('[data-agent="turn-error"]');
        await expect(error).toBeVisible();
        const bubble = page.locator('[data-agent="transcript"] [data-message-role="user"]').last();
        await expect(bubble).toContainText("Which roles fit?");
        await page.waitForTimeout(300);
        const [a, b, n, l] = [await error.boundingBox(), await bubble.boundingBox(), await page.locator('[data-agent="notices"]').boundingBox(), await page.locator('[data-agent="transcript"]').boundingBox()];
        const meet = (p: typeof a, q: typeof a) => p!.x < q!.x + q!.width && q!.x < p!.x + p!.width && p!.y < q!.y + q!.height && q!.y < p!.y + p!.height;
        expect(meet(a, b), `alert ${JSON.stringify(a)} against bubble ${JSON.stringify(b)}`).toBe(false);
        expect(meet(n, b), `the notices ${JSON.stringify(n)} against bubble ${JSON.stringify(b)}`).toBe(false);
        // The bubble shows whole: the transcript (a scroll pane at 1100px and up) does not cut off its lower edge.
        expect(b!.y + b!.height, `bubble ${JSON.stringify(b)} inside the transcript ${JSON.stringify(l)}`).toBeLessThanOrEqual(l!.y + l!.height + 1);
        await expect(error).toBeInViewport();
      });
    }
  }

  test("B3: a streamed reply is announced once, complete, after its last token; the person's own message is not announced", async ({ page }) => {
    await page.addInitScript(() => {
      const LIVE = '[role=log]:not([aria-live=off]), [role=alert], [role=status], [aria-live]:not([aria-live=off])';
      const out: string[] = [];
      (window as unknown as { __live: string[] }).__live = out;
      new MutationObserver((records) => {
        for (const r of records) {
          const at = r.target instanceof Element ? r.target : r.target.parentElement;
          if (at?.closest(LIVE)) {
            // Every change inside a live region, empty ones included.
            out.push((r.type === "characterData" ? r.target.textContent ?? "" : [...r.addedNodes].map((n) => n.textContent ?? "").join("")).trim());
          } else {
            for (const n of r.addedNodes) if (n instanceof Element && (n.matches(LIVE) || n.querySelector(LIVE))) out.push((n.textContent ?? "").trim());
          }
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    await composer(page).fill("Which roles fit?");
    await page.evaluate(() => {
      (window as unknown as { __live: string[] }).__live.length = 0;
    });
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-agent="transcript"]').getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(800);
    const live = await page.evaluate(() => (window as unknown as { __live: string[] }).__live);
    const ofReply = live.filter((t) => ["found:", "Acme", "fits", "best."].some((w) => t.includes(w)));
    expect(ofReply, `every live change that carries the reply: ${JSON.stringify(live)}`).toEqual([expect.stringContaining(HARNESS_REPLY)]);
    expect(live.filter((t) => t.includes("Which roles fit?")), "the person's own message is not announced back").toEqual([]);
  });

  for (const mode of ["light", "dark"] as const) {
    test(`B6: ${mode}: the focused composer shows one focus ring, following its rounded shape`, async ({ page }) => {
      await setMode(page, mode);
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-conversation");
      await composer(page).focus();
      await page.keyboard.press("a");
      const rings = await page.evaluate(() => {
        const out: { tag: string; how: string; radius: number }[] = [];
        let el: Element | null = document.activeElement;
        while (el && !el.matches('[data-agent="composer"]')) {
          const s = getComputedStyle(el);
          if (s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) > 0) out.push({ tag: el.className.toString().split(" ")[0], how: `outline ${s.outlineColor}`, radius: Number.parseFloat(s.borderTopLeftRadius) });
          // A box-shadow ring (not an inset highlight).
          if (s.boxShadow !== "none" && !s.boxShadow.includes("inset")) out.push({ tag: el.className.toString().split(" ")[0], how: `shadow ${s.boxShadow}`, radius: Number.parseFloat(s.borderTopLeftRadius) });
          el = el.parentElement;
        }
        return out;
      });
      expect(rings, JSON.stringify(rings)).toHaveLength(1);
      expect(rings[0].radius, "the ring follows the composer's rounded shape").toBeGreaterThan(4);
    });
  }

  test("B7: while a reply streams, Send looks not ready and says a reply is on its way; Enter keeps the draft and sends nothing", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    const send = page.locator('[data-agent="composer"] button[type="submit"]');
    const look = () => send.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color, opacity: s.opacity, disabled: el.getAttribute("aria-disabled"), busy: el.getAttribute("aria-busy") };
    });
    // What Send's name and description say.
    const said = () =>
      send.evaluate((el) => `${el.getAttribute("aria-label") ?? el.textContent ?? ""} ${(el.getAttribute("aria-describedby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ")}`);
    await composer(page).fill("Which roles fit?");
    await expect(send).not.toHaveAttribute("aria-disabled", "true");
    await page.waitForTimeout(400); // its colour transition has settled
    const ready = await look();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await sends(page)).length).toBe(1);
    await composer(page).fill("And in Berlin?");
    await page.waitForTimeout(400);
    const during = await look();
    expect(during.disabled === "true" || during.busy === "true", `aria-disabled or aria-busy while streaming: ${JSON.stringify(during)}`).toBe(true);
    expect({ bg: during.bg, color: during.color, opacity: during.opacity }, "Send looks different from ready").not.toEqual({ bg: ready.bg, color: ready.color, opacity: ready.opacity });
    expect(await said(), "Send says a reply is on its way").toMatch(/reply/i);
    await composer(page).focus();
    await page.keyboard.press("Enter");
    await expect(composer(page)).toHaveValue("And in Berlin?");
    expect(await sends(page), "Enter during the stream sends nothing").toHaveLength(1);
    await expect(page.locator('[data-agent="transcript"]').getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
    await expect.poll(said).not.toMatch(/reply/i);
    const after = await look();
    expect(after.disabled === "true" || after.busy === "true", "ready again").toBe(false);
  });
});

test.describe("fix round 1: renderers (A3, A9, B8) and code (B4)", () => {
  for (const mode of ["light", "dark"] as const) {
    test(`A3: ${mode}: a pressed filter has a fill, a boundary and a check that the unpressed one has not; the reading sweep stays clean`, async ({ page }) => {
      await setMode(page, mode);
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-tradeoff-matrix");
      const toggle = page.getByRole("button", { name: "Remote only" });
      await expect(toggle).toBeVisible();
      const look = () => toggle.evaluate((el) => {
        const s = getComputedStyle(el);
        return { pressed: el.getAttribute("aria-pressed"), bg: s.backgroundColor, border: s.borderTopColor, shadow: s.boxShadow, check: !!el.querySelector("[data-pressed-mark] svg") };
      });
      if ((await look()).pressed === "true") await toggle.click();
      await page.mouse.move(0, 0);
      const off = await look();
      await toggle.click();
      await page.mouse.move(0, 0);
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      // The fill transitions in (Astryx's button, 125ms): read it once it has settled, not on its first frame.
      await expect.poll(async () => (await look()).bg, "the fill differs").not.toBe(off.bg);
      await page.waitForTimeout(200);
      const on = await look();
      expect(off.check, "no check while off").toBe(false);
      expect(on.check, "a check while on").toBe(true);
      expect(on.bg, "the fill differs").not.toBe(off.bg);
      expect(`${on.border} ${on.shadow}`, "the boundary differs").not.toBe(`${off.border} ${off.shadow}`);
      const reading = await unreadableText(page);
      expect(reading.failures).toEqual([]);
      expect(await offPaletteColours(page, mode === "light" ? 0 : 1)).toEqual([]);
    });

    test(`A9: ${mode}: the funnel's series and the pay bands are drawn in the theme's categorical data colours of this mode`, async ({ page }) => {
      await setMode(page, mode);
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-funnel-diagnostic");
      const marks = page.locator(".native-funnel__seg, .native-funnel__dot");
      await expect(marks.first()).toBeVisible();
      const fills = await marks.evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).backgroundColor))]);
      const i = mode === "light" ? 0 : 1;
      const data = [palette.data1, palette.data2, palette.data3, palette.data4, palette.data5, palette.data6].map((d) => rgb(d[i]));
      expect(fills.length, `several series: ${fills.join(", ")}`).toBeGreaterThan(2);
      expect(fills.filter((f) => !data.includes(f)), "every series colour is a categorical data colour of this mode").toEqual([]);
      // C2: the trade-off matrix's pay bands (the "blue bar" seen on real data) are the categorical blue of this mode.
      await open(page, "agent-page-tradeoff-matrix");
      const bands = page.locator(".native-pay-band__fill");
      await expect(bands.first()).toBeVisible();
      const bandFills = await bands.evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).backgroundColor))]);
      expect(bandFills, "the pay bands are this mode's categorical blue").toEqual([rgb(palette.data4[i])]);
    });
  }

  test("B8: every renderer slider's thumb takes a press anywhere in a 44x44 box", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-tradeoff-matrix");
    const thumbs = page.locator('[data-agent="workspace"] .astryx-slider-thumb');
    await expect(thumbs.first()).toBeVisible();
    const misses = await thumbs.evaluateAll((els) =>
      els.flatMap((thumb, n) => {
        const r = thumb.getBoundingClientRect();
        const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
        return [[-21, -21], [21, -21], [-21, 21], [21, 21], [0, -21], [0, 21], [-21, 0], [21, 0]]
          .filter(([dx, dy]) => document.elementFromPoint(cx + dx, cy + dy)?.closest(".astryx-slider-thumb") !== thumb)
          .map(([dx, dy]) => `thumb ${n} (${Math.round(r.width)}x${Math.round(r.height)}) misses ${dx},${dy}`);
      }),
    );
    expect(misses).toEqual([]);
  });

  for (const width of [320, 390]) {
    test(`B4: at ${width}: a 205-character code line stays one line and scrolls inside its own box, a named tab stop with a ring`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "agent-page-long");
      const block = page.locator('[data-agent="transcript"] .agent-markdown__code').first();
      await expect(block).toBeAttached();
      const scroller = block.locator('[role="group"]').first();
      const g = await block.evaluate((el) => {
        const pre = el.querySelector("pre")!;
        const code = pre.querySelector("code") ?? pre;
        const longest = code.textContent!.split("\n").reduce((a, b) => (b.length > a.length ? b : a), "");
        const lineHeight = Number.parseFloat(getComputedStyle(code).lineHeight) || 20;
        const scroll = el.querySelector<HTMLElement>('[role="group"]')!;
        return {
          ws: getComputedStyle(code).whiteSpace,
          longest: longest.length,
          lines: Math.round(code.getBoundingClientRect().height / lineHeight),
          sw: scroll.scrollWidth,
          cw: scroll.clientWidth,
          pageSw: document.documentElement.scrollWidth,
          pageCw: document.documentElement.clientWidth,
        };
      });
      expect(g.longest).toBeGreaterThanOrEqual(200);
      expect(g.ws, "no wrapping").toBe("pre");
      expect(g.lines, "the code's few lines stay few").toBeLessThanOrEqual(3);
      expect(g.sw, "the block scrolls sideways inside itself").toBeGreaterThan(g.cw);
      expect(g.pageSw, "the page does not").toBeLessThanOrEqual(g.pageCw);
      await expect(scroller).toHaveAttribute("tabindex", "0");
      // Named for what it is, the language after it (fix round 2, B4).
      await expect(scroller).toHaveAccessibleName("Code, ts");
      await scroller.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(scroller).toBeFocused();
      const ring = await scroller.evaluate((el) => {
        const s = getComputedStyle(el);
        return (s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none";
      });
      expect(ring, "a visible focus ring").toBe(true);
    });
  }
});

test.describe("fix round 1: toasts (B5)", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const [tone, extra] of [["info", ""], ["error", "&fail=1"]] as const) {
      test(`B5: ${mode}: with the ${tone} toast showing, the palette and reading sweeps pass`, async ({ page }) => {
        await setMode(page, mode);
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, "agent-page-funnel-diagnostic", extra);
        await page.getByRole("button", { name: "Pin to Analytics" }).click();
        const toast = page.locator(".astryx-toast").first();
        await expect(toast).toBeVisible();
        await expect(toast).toContainText(tone === "error" ? "could not run" : "Nothing was saved");
        await page.mouse.move(0, 0);
        await page.waitForTimeout(450);
        expect(await offPaletteColours(page, mode === "light" ? 0 : 1), "palette").toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, "reading").toEqual([]);
      });
    }
  }
});

test.describe("fix round 1: the phone layout keeps the old spacing (B10)", () => {
  test("at 390 with no workspace, the transcript adds no inner padding and keeps 12px between messages @size", async ({ page }) => {
    if (!isTouch()) await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "agent-page-conversation");
    const g = await page.locator('[data-agent="transcript"]').evaluate((log) => {
      const items = [...log.querySelectorAll(":scope > div > article")].map((a) => a.getBoundingClientRect());
      return {
        firstOffset: Math.round(items[0].top - log.getBoundingClientRect().top),
        lastOffset: Math.round(log.getBoundingClientRect().bottom - items[items.length - 1].bottom),
        gaps: items.slice(1).map((r, i) => Math.round(r.top - items[i].bottom)),
      };
    });
    expect(g.firstOffset, "no padding above the first message").toBe(0);
    expect(g.lastOffset, "nor below the last").toBe(0);
    expect(new Set(g.gaps), `gaps ${g.gaps.join(",")}`).toEqual(new Set([12]));
  });
});

// Fix round 1, D5: the workspace tab strip's scroll arrows are 44px wide here, and Astryx's edge fade is 32px, so a
// label ran on under an arrow and was cut by the arrow's edge. The strip draws nothing under an arrow and fades in
// after it. Read from the pixels: with a label lying across the arrow's inner edge, the column just inside the strip
// is all but the background, and the label is at full strength once the fade has run.
/** The largest difference of any pixel in `clip` from `rgb`, in any channel (0 to 255). */
async function farthestFrom(page: Page, clip: { x: number; y: number; width: number; height: number }, rgb: number[]): Promise<number> {
  const png = (await page.screenshot({ clip })).toString("base64");
  const bench = await page.context().newPage();
  try {
    return await bench.evaluate(async ({ png, rgb }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let far = 0;
      for (let i = 0; i < data.length; i += 4) far = Math.max(far, Math.abs(data[i] - rgb[0]), Math.abs(data[i + 1] - rgb[1]), Math.abs(data[i + 2] - rgb[2]));
      return far;
    }, { png, rgb });
  } finally {
    await bench.close();
  }
}

// Task M fix round 1, D9: every conversation in the sidebar had a tooltip that drew its title again over the row
// above, on hover and at once on keyboard focus, cut or not; Tab down the list and several were on the page together
// (the "ghost labels" of the live check's screenshot of ?cutoff=1, dark, 1440). A title that fits is drawn once;
// one that is cut is shown in full, beside the list when the pointer rests on it.
type DrawnTip = { text: string; box: [number, number, number, number] };

/** Records, each frame from the first, every tooltip that is drawn: its text and box. */
async function recordTooltips(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const frames: unknown[] = [];
    (window as unknown as { __tipFrames: unknown[] }).__tipFrames = frames;
    const sample = () => {
      const drawn = [...document.querySelectorAll<HTMLElement>('[role="tooltip"]')]
        .filter((tip) => {
          const style = getComputedStyle(tip);
          const box = tip.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && (!tip.hasAttribute("popover") || tip.matches(":popover-open"));
        })
        .map((tip) => {
          const box = tip.getBoundingClientRect();
          return { text: (tip.textContent ?? "").trim(), box: [box.left, box.top, box.right, box.bottom] };
        });
      if (drawn.length > 0) frames.push(drawn);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}
const tooltipFrames = (page: Page) => page.evaluate(() => (window as unknown as { __tipFrames: DrawnTip[][] }).__tipFrames.splice(0));

for (const mode of ["light", "dark"] as const) {
  test.describe(`a conversation's title is drawn again only where it is cut (${mode})`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    test("at 1440: nothing on load; Tab down the list and the pointer on a title that fits draw no tooltip; a cut title is shown in full beside the list", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await recordTooltips(page);
      await open(page, "agent-page-conversation", "&cutoff=1");
      const rows = page.locator(".agent-threads__item");
      await expect(rows).toHaveCount(5);
      const titles = await rows.evaluateAll((els) =>
        els.map((el) => {
          const title = el.querySelector<HTMLElement>(".agent-threads__title")!;
          const box = title.getBoundingClientRect();
          return { name: el.getAttribute("aria-label") ?? "", cut: title.scrollWidth > title.clientWidth, label: [box.left, box.top, box.right, box.bottom] as [number, number, number, number] };
        }),
      );
      // The fixture: the first title is too long for the column, the other four fit.
      expect(titles.map((t) => t.cut)).toEqual([true, false, false, false, false]);
      const overLabel = (tip: DrawnTip) => titles.some(({ label }) => tip.box[0] < label[2] - 0.5 && tip.box[2] > label[0] + 0.5 && tip.box[1] < label[3] - 0.5 && tip.box[3] > label[1] + 0.5);
      await page.waitForTimeout(500);
      expect(await tooltipFrames(page), "tooltips drawn while the page loaded").toEqual([]);

      // Keyboard focus on the cut title: its full text is shown (the reader who cannot hover is not left with "…").
      await page.getByRole("button", { name: "New conversation" }).focus();
      await page.keyboard.press("Tab");
      await expect(rows.nth(0)).toBeFocused();
      await expect(page.getByRole("tooltip")).toHaveText(titles[0].name);
      await expect.poll(() => page.getByRole("tooltip").evaluate((tip) => Number(getComputedStyle(tip).opacity)), { message: "the tooltip has faded in" }).toBe(1);
      // Then down through the other four rows and back up as fast as keys go, and whatever opened is left to close.
      for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
      await expect(rows.nth(4)).toBeFocused();
      for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
      await expect(rows.nth(1)).toBeFocused();
      await page.waitForTimeout(700);
      const tabbed = await tooltipFrames(page);
      expect([...new Set(tabbed.flat().map((tip) => tip.text))], "every text a tooltip drew: the cut title and no title that fits").toEqual([titles[0].name]);
      expect(Math.max(0, ...tabbed.map((frame) => frame.length)), "tooltips on the page in one frame").toBeLessThanOrEqual(1);
      await expect(page.getByRole("tooltip")).toHaveCount(0);

      // The pointer, resting on each title that fits.
      for (let i = 1; i < 5; i++) {
        await rows.nth(i).hover();
        await page.waitForTimeout(450);
      }
      expect(await tooltipFrames(page), "tooltips drawn for titles that fit").toEqual([]);

      // The pointer on the cut title: its full text, beside the list, over no row's label.
      await rows.nth(0).hover();
      const tip = page.getByRole("tooltip");
      await expect(tip).toHaveText(titles[0].name);
      await expect(tip).toBeVisible();
      await page.waitForTimeout(300);
      const hovered = await tooltipFrames(page);
      expect(hovered.length).toBeGreaterThan(0);
      expect(hovered.flat().filter(overLabel).slice(0, 2), "frames with the tooltip over a row's label").toEqual([]);
      expect(Math.max(...hovered.map((frame) => frame.length))).toBe(1);
      const row = (await rows.nth(0).boundingBox())!;
      const box = (await tip.boundingBox())!;
      expect(box.x, "beside the list: it starts past the title").toBeGreaterThanOrEqual(titles[0].label[2] - 0.5);
      expect(box.y + box.height / 2, "level with its row").toBeGreaterThan(row.y);
      expect(box.y + box.height / 2).toBeLessThan(row.y + row.height);
      expect(await offPaletteColours(page, mode === "light" ? 0 : 1), "palette, with the tooltip open").toEqual([]);
      await page.mouse.move(800, 500);
      await expect(tip).toHaveCount(0);
    });
  });
}

for (const mode of ["light", "dark"] as const) {
  test.describe(`the workspace tab strip's scroll arrows sit over no label (${mode})`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    for (const width of [768, 390]) {
      test(`at ${width}: under each arrow the strip is clear, and a label fades in after it`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, "agent-page-workspace-long-tabs");
        const list = page.locator(".agent-ws-tabs");
        const strip = list.locator('[role="tablist"]');
        await expect(strip).toBeVisible();
        const arrowAt = (chevron: "left" | "right") => list.locator(`> button:has(.lucide-chevron-${chevron})`);
        // The middle of the strip: tabs run off both ends, so both arrows are on the page.
        await strip.evaluate((el) => el.scrollTo({ left: (el.scrollWidth - el.clientWidth) / 2, behavior: "instant" }));
        await expect(arrowAt("left")).toBeVisible();
        await expect(arrowAt("right")).toBeVisible();
        const geometry = await list.evaluate((el) => {
          const strip = el.querySelector<HTMLElement>('[role="tablist"]')!;
          const box = (b: Element) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
          const cs = getComputedStyle(strip);
          const wrapper = getComputedStyle(el);
          return {
            start: box(el.querySelector(":scope > button:has(.lucide-chevron-left)")!),
            end: box(el.querySelector(":scope > button:has(.lucide-chevron-right)")!),
            strip: box(strip),
            scrollPadding: [Number.parseFloat(cs.scrollPaddingLeft), Number.parseFloat(cs.scrollPaddingRight)],
            gutter: [Number.parseFloat(wrapper.paddingLeft), Number.parseFloat(wrapper.paddingRight)],
            fill: (getComputedStyle(el.querySelector(":scope > button")!).backgroundColor.match(/\d+/g) ?? []).slice(0, 3).map(Number),
          };
        });
        expect(geometry.fill, "the arrow's fill, read as rgb").toHaveLength(3);
        expect(geometry.start.width, "the arrow is a 44px target").toBeGreaterThanOrEqual(44);
        // Both arrows have their own space outside the scrollport. Inside it
        // reserve enough room for the focus ring and the label's edge fade.
        expect(Math.min(...geometry.gutter), "neither arrow can cover a tab").toBeGreaterThanOrEqual(Math.max(geometry.start.width, geometry.end.width));
        expect(Math.min(...geometry.scrollPadding), "a scrolled label clears the fade with its 12px padding").toBeGreaterThanOrEqual(12);
        for (const edge of ["start", "end"] as const) {
          const arrow = geometry[edge];
          const inner = edge === "start" ? arrow.x + arrow.width : arrow.x;
          // Lay a tab's label across the arrow's inner edge: the label is the tab's middle.
          await strip.evaluate((el, inner) => {
            const tabs = [...el.querySelectorAll<HTMLElement>('[role="tab"]')];
            const tab = tabs[Math.floor(tabs.length / 2)];
            const r = tab.getBoundingClientRect();
            el.scrollBy({ left: r.left + r.width / 2 - inner, behavior: "instant" });
          }, inner);
          await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
          const crossing = await strip.evaluate((el, inner) => [...el.querySelectorAll<HTMLElement>('[role="tab"]')].some((tab) => { const r = tab.getBoundingClientRect(); return r.left + 40 < inner && r.right - 40 > inner; }), inner);
          expect(crossing, `a tab lies across the ${edge} arrow's inner edge`).toBe(true);
          const row = { y: Math.round(arrow.y) + 8, height: Math.round(arrow.height) - 16 };
          // The 3px of strip next to the arrow, and 3px further in, past the fade (24px).
          const beside = edge === "start" ? inner : inner - 3;
          const past = edge === "start" ? inner + 30 : inner - 33;
          const besideFar = await farthestFrom(page, { x: Math.round(beside), width: 3, ...row }, geometry.fill);
          // A 40-character label has ink in any 60px of its length; one 3px column may fall between two letters.
          const pastFar = await farthestFrom(page, { x: Math.round(edge === "start" ? past : past - 57), width: 60, ...row }, geometry.fill);
          expect(pastFar, `past the fade at the ${edge}, the label is drawn`).toBeGreaterThan(90);
          expect(besideFar, `next to the ${edge} arrow, the strip is all but clear`).toBeLessThan(pastFar / 3);
        }
      });
    }
  });
}

// Fix round 1, D8: a region that scrolls can be reached and scrolled from the keyboard (axe's
// `scrollable-region-focusable`). A wide table in a reply scrolls inside Astryx Table's wrapper, a group named "Table"
// (a rule of ours had made the table itself the scroller, which nothing could focus); a generated document's page in
// the prep blocks is a named region. Each takes Tab, shows the theme's ring and scrolls with the arrow keys.
test.describe("a scroll region takes Tab, is named, shows the theme's ring and scrolls from the keyboard", () => {
  const themeRing = (l: Locator) => l.evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: Number.parseFloat(s.outlineWidth), colour: s.outlineColor };
  });
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

  for (const width of [390, 320]) {
    test(`at ${width}: the wide table in a reply`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "agent-page-long");
      const table = page.locator('[data-agent="transcript"] table').first();
      await expect(table).toBeAttached();
      const scroller = page.locator('[data-agent="transcript"] .astryx-table-scroll-wrapper').first();
      await expect(scroller).toHaveAttribute("tabindex", "0");
      await expect(scroller).toHaveAttribute("role", "group");
      await expect(scroller).toHaveAccessibleName("Table");
      const g = await scroller.evaluate((el) => {
        const table = el.querySelector("table")!;
        return {
          sw: el.scrollWidth, cw: el.clientWidth, overflowX: getComputedStyle(el).overflowX,
          tableOverflowX: getComputedStyle(table).overflowX, tableDisplay: getComputedStyle(table).display,
          pageSw: document.documentElement.scrollWidth, pageCw: document.documentElement.clientWidth,
        };
      });
      expect(g.sw, "the wrapper scrolls sideways").toBeGreaterThan(g.cw);
      expect(g.overflowX, "the wrapper is the scroller").toMatch(/auto|scroll/);
      expect(g.tableOverflowX, "the table itself is not a scroller").toBe("visible");
      expect(g.tableDisplay).toBe("table");
      expect(g.pageSw, "the page does not scroll sideways").toBeLessThanOrEqual(g.pageCw);
      // No scroller on the page is out of the keyboard's reach: every element that scrolls is focusable or holds
      // something that is (what axe's rule asks).
      const unreachable = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("body *")]
          .filter((el) => {
            const s = getComputedStyle(el);
            const scrolls = (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1) || (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1);
            return scrolls && el.getClientRects().length > 0 && el.tabIndex < 0 && !el.querySelector('a[href], button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])');
          })
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`),
      );
      expect(unreachable, "scrollers the keyboard cannot reach").toEqual([]);
      await scroller.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(scroller).toBeFocused();
      const ring = await themeRing(scroller);
      expect(ring.style, "a focus ring").not.toBe("none");
      expect(ring.width).toBeGreaterThanOrEqual(2);
      expect(ring.colour, "the theme's focus colour").toBe(rgb(palette.focus[0]));
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => scroller.evaluate((el) => el.scrollLeft), { message: "ArrowRight scrolls the table" }).toBeGreaterThan(0);
    });
  }

  test("the narrow résumé toolbar and comment counts show every label @size", async ({ page }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await open(page, "agent-page-live-document");
      const labels = page.locator(".live-doc__toolbar, .live-doc__comments").locator('[role="radio"] > span:last-child');
      await expect(labels).toHaveCount(6);
      await page.evaluate(() => document.fonts.ready);
      const cropped = await labels.evaluateAll((els) =>
        els.filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
          .map((el) => el.textContent));
      expect(cropped).toEqual([]);
    }
  });

  for (const mode of ["light", "dark"] as const) {
    for (const width of [1440, 390]) {
      test(`agent-page-live-document at ${width}, ${mode}: the résumé confirmation is visible inside the pane @size`, async ({ page }) => {
        await setMode(page, mode);
        await page.setViewportSize({ width, height: 844 });
        await open(page, "agent-page-live-document");
        const trigger = page.getByRole("button", { name: "Use as profile résumé" });
        await trigger.click();
        const panel = page.getByRole("region", { name: "Confirm profile résumé replacement" });
        await expect(panel).toBeInViewport({ ratio: 0.99 });
        await expect(panel).toBeFocused();
        await panel.getByRole("button", { name: "Cancel" }).click();
        await expect(trigger).toBeFocused();
      });

      test(`agent-page-live-document at ${width}, ${mode}: inline code uses the theme font, and the expanded revision takes Tab and scrolls`, async ({ page }) => {
        await setMode(page, mode);
        await page.setViewportSize({ width, height: 900 });
        await open(page, "agent-page-live-document");
        const code = page.getByTestId("live-doc-paper").getByText("buildctl", { exact: true });
        const font = await code.evaluate((el) => {
          const style = getComputedStyle(el);
          return { family: style.fontFamily, token: style.getPropertyValue("--font-family-code").trim() };
        });
        expect(font.token).not.toBe("");
        expect(font.family, "inline code").toBe(font.token);
        const preview = await openRevisionPreview(page);
        await page.keyboard.press("Tab");
        await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(preview).toBeFocused();
        const m = mode === "light" ? 0 : 1;
        expect(await themeRing(preview)).toEqual({ style: "solid", width: 2, colour: rgb(palette.focus[m]) });
        await expect(preview).toHaveCSS("outline-offset", "3px");
        await page.keyboard.press("ArrowDown");
        await expect.poll(() => preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        expect(await smallControls(page)).toEqual([]);
        expect(await offPaletteColours(page, m)).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.read).toBeGreaterThan(10);
        expect(reading.failures).toEqual([]);
        expect(reading.unassessed).toEqual([]);
      });
    }

    test(`at 390, ${mode}: a generated document's page in the prep blocks`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
      await page.emulateMedia({ colorScheme: mode });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/ui-gallery/states/agent-blocks-prep", { waitUntil: "networkidle" });
      const regions = page.locator(".agent-block-page");
      expect(await regions.count()).toBeGreaterThan(0);
      for (let i = 0; i < (await regions.count()); i++) {
        const region = regions.nth(i);
        await expect(region).toHaveAttribute("role", "region");
        await expect(region).toHaveAttribute("tabindex", "0");
        await expect(region).toHaveAccessibleName(/^(Tailored résumé|Cover letter) text$/);
      }
      const scrolling = await regions.evaluateAll((els) => els.findIndex((el) => el.scrollHeight > el.clientHeight + 1));
      expect(scrolling, "one of the pages is taller than its box").toBeGreaterThanOrEqual(0);
      const region = regions.nth(scrolling);
      await region.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(region).toBeFocused();
      const ring = await themeRing(region);
      expect(ring.style, "a focus ring").not.toBe("none");
      expect(ring.width).toBeGreaterThanOrEqual(2);
      expect(ring.colour, "the theme's focus colour").toBe(rgb(palette.focus[mode === "light" ? 0 : 1]));
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => region.evaluate((el) => el.scrollTop), { message: "ArrowDown scrolls the page of the document" }).toBeGreaterThan(0);
    });
  }
});

/** Records every non-empty value the reply announcer element itself takes, from now on (fix round 2, A9). */
/**
 * Opens a state with the reply announcer recorded from the page's first parse (fix round 3, A5): its text when it
 * first exists (must be empty), and every value it took, read from the mutation records themselves (a text node's
 * old value on each change, the text of nodes removed), so a partial value replaced within one delivery is kept.
 */
async function openRecordingAnnouncer(page: Page, state: string, extra = "") {
  await page.addInitScript(() => {
    const w = window as unknown as { __announcer: string[]; __announcerAtLoad: string | null };
    w.__announcer = [];
    w.__announcerAtLoad = null;
    const seen = (text: string | null | undefined) => {
      const t = (text ?? "").trim();
      if (t !== "" && w.__announcer.at(-1) !== t) w.__announcer.push(t);
    };
    const watch = (el: Element) => {
      w.__announcerAtLoad = el.textContent ?? "";
      new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === "characterData") seen(r.oldValue);
          for (const n of r.removedNodes) seen(n.textContent);
        }
        seen(el.textContent);
      }).observe(el, { subtree: true, childList: true, characterData: true, characterDataOldValue: true });
    };
    const find = () => document.querySelector('[data-agent="reply-announcer"]');
    const first = find();
    if (first) watch(first);
    else {
      const wait = new MutationObserver(() => {
        const el = find();
        if (!el) return;
        wait.disconnect();
        watch(el);
      });
      wait.observe(document, { subtree: true, childList: true });
    }
  });
  await open(page, state, extra);
  expect(await page.evaluate(() => (window as unknown as { __announcerAtLoad: string | null }).__announcerAtLoad), "the announcer is empty at load").toBe("");
}
const announcerValues = (page: Page) => page.evaluate(() => (window as unknown as { __announcer?: string[] }).__announcer ?? []);

test.describe("fix round 2: the reply announcer (A1, A9)", () => {
  test("A9: a streamed reply is announced once, whole: the announcer's every value is that one reply", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openRecordingAnnouncer(page, "agent-page-conversation");
    await composer(page).fill("Which roles fit?");
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-agent="transcript"]').getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(800);
    expect(await announcerValues(page)).toEqual([HARNESS_REPLY]);
  });

  test("A1: a blocking refusal after a reply announces nothing: the previous reply is not read out again", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openRecordingAnnouncer(page, "agent-page-conversation");
    // The route refuses the send for the budget (a 429), as production can; only this page's fetch is changed.
    await page.evaluate(() => {
      const before = window.fetch;
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
        String(input instanceof Request ? input.url : input).endsWith("/api/agent")
          ? Promise.resolve(Response.json({ error: "agent_budget_exhausted", reason: "daily_ceiling" }, { status: 429 }))
          : before(input, init);
    });
    await composer(page).fill("One more question");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Today's agent budget is used up")).toBeVisible();
    await page.waitForTimeout(800);
    expect(await announcerValues(page), "nothing: the notice announces itself").toEqual([]);
  });

  // Fix round 3 (A1, B2): the waiting reply already says "Approve it below."; the reply after the approval is announced
  // as only what the continuation added, never the earlier text again and never glued to it.
  for (const answer of ["Start preparing", "Cancel"] as const) {
    test(`A1/B2: after "${answer}" on an approval, only the continuation is announced`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openRecordingAnnouncer(page, "agent-page-approval");
      const card = page.getByRole("group", { name: APPROVAL_TITLE });
      await expect(card).toBeVisible();
      const before = (await page.locator('[data-agent="transcript"]').textContent()) ?? "";
      expect(before, "the waiting reply has text of its own").toContain("Approve it below.");
      await card.getByRole("button", { name: answer }).click();
      await expect(page.locator('[data-agent="transcript"]').getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(800);
      expect(await announcerValues(page)).toEqual([HARNESS_REPLY]);
    });
  }
});

test.describe("fix round 2: panes (A2, A8, B2)", () => {
  // Headless Chrome lets no synthetic drag interrupt the switch's smooth scroll (the finger's moves are applied once
  // it has ended), so this cannot recreate the race the unit tests drive (usePanes.test.tsx, fix round 2, A2); it
  // checks the real sequence end to end: a finger down at once, then a drag back, ends on the chat with the switch
  // agreeing, and nothing moves the track back to the workspace afterwards.
  test("A2: Workspace tapped, then at once a touch drag back to the chat: the track ends on the chat, the switch agrees @size", async ({ page }) => {
    test.skip(!isTouch(), "a real touch drag: the phone project");
    await open(page, "agent-page-workspace-tabs");
    const sw = page.locator('[data-agent="pane-switch"]');
    const toWs = sw.getByRole("radio", { name: /^Workspace/ });
    const toChat = sw.getByRole("radio", { name: /^Chat/ });
    await expect(sw).toBeVisible();
    const track = (await page.locator('[data-agent="panes"]').boundingBox())!;
    const y = Math.round(track.y + Math.min(200, track.height / 2));
    const x0 = Math.round(track.x + track.width * 0.3);
    const cdp = await page.context().newCDPSession(page);
    await toWs.tap();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + Math.round((track.width * 0.65 * i) / 12), y }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    // Well past any fixed settle time: nothing moves the track back to the workspace.
    await page.waitForTimeout(1_800);
    const g = await paneGeometry(page);
    expect(g.chat.inView, `the chat is in view: ${JSON.stringify(g)}`).toBe(true);
    await expect(toChat, "the switch agrees").toBeChecked();
    expect(g.chatInert).toBe(false);
  });

  test("A2: Workspace tapped with no gesture after it: the track ends on the workspace @size", async ({ page }) => {
    if (!isTouch()) await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "agent-page-workspace-tabs");
    const toWs = page.locator('[data-agent="pane-switch"]').getByRole("radio", { name: /^Workspace/ });
    await press(page, toWs);
    await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
    await page.waitForTimeout(1_200);
    expect((await paneGeometry(page)).ws.inView).toBe(true);
    await expect(toWs).toBeChecked();
  });

  for (const how of ["a swipe", "the browser's Back"] as const) {
    test(`A8/B2: focus inside the workspace when ${how} makes it inert: focus goes to the switch, not the page @size`, async ({ page }) => {
      if (!isTouch()) await page.setViewportSize({ width: 390, height: 844 });
      await open(page, "agent-page-workspace-tabs");
      const sw = page.locator('[data-agent="pane-switch"]');
      await press(page, sw.getByRole("radio", { name: /^Workspace/ }));
      await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
      await page.waitForTimeout(400);
      const inWs = page.locator('[data-agent="panes"] > [data-agent="workspace"] [role="tab"]').first();
      await inWs.focus();
      await expect(inWs).toBeFocused();
      if (how === "a swipe") await swipe(page, "chat");
      else await page.goBack();
      await expect(sw.getByRole("radio", { name: /^Chat/ })).toBeChecked();
      await expect.poll(async () => (await paneGeometry(page)).wsInert).toBe(true);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => document.activeElement === document.body), "focus did not fall to the page").toBe(false);
      await expect(sw.getByRole("radio", { name: /^Chat/ }), "on the switch's selected segment").toBeFocused();
    });
  }

  test("A8: focus inside the chat when a swipe makes it inert: focus goes to the switch @size", async ({ page }) => {
    if (!isTouch()) await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "agent-page-workspace-tabs");
    const sw = page.locator('[data-agent="pane-switch"]');
    const inChat = page.locator('[data-agent="panes"] > [data-agent="chat"] button').first();
    await inChat.focus();
    await expect(inChat).toBeFocused();
    await swipe(page, "workspace");
    await expect(sw.getByRole("radio", { name: /^Workspace/ })).toBeChecked();
    await expect.poll(async () => (await paneGeometry(page)).chatInert).toBe(true);
    await page.waitForTimeout(300);
    await expect(sw.getByRole("radio", { name: /^Workspace/ })).toBeFocused();
  });
});

test.describe("fix round 2: the chat (A3, A5, B3)", () => {
  test("A3: a failed approval request in the gallery shows what production shows: the general failure alert once, one request, focus kept", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-approval", "&fail=1");
    const card = page.getByRole("group", { name: APPROVAL_TITLE });
    await expect(card).toBeVisible();
    const start = card.getByRole("button", { name: "Start preparing" });
    await start.click();
    await start.click({ timeout: 500 }).catch(() => {});
    const error = page.locator('[data-agent="turn-error"]');
    await expect(error).toBeVisible();
    await page.waitForTimeout(400);
    expect(await sends(page), "one request").toHaveLength(1);
    expect(JSON.stringify((await sends(page))[0].body)).toContain('"kind":"approval"');
    await expect(page.locator('[data-agent="turn-error"]')).toHaveCount(1);
    await expect(page.getByText("Your answer could not be sent")).toHaveCount(0);
    await expect(card, "the answered card went with the request").toHaveCount(0);
    expect(await focusIsReal(page), "focus did not fall to the page").toBe(true);
  });

  test("A5: scrolled up to read, a growing composer leaves the reading position where it is", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-long");
    const transcript = page.locator('[data-agent="transcript"]');
    const pos = () => transcript.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight, h: el.clientHeight }));
    const before = await pos();
    expect(before.max, "the transcript scrolls").toBeGreaterThan(400);
    await transcript.evaluate((el) => void (el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 3)));
    await page.waitForTimeout(200);
    const reading = await pos();
    await composer(page).fill("one\ntwo\nthree\nfour\nfive\nsix");
    await page.waitForTimeout(300);
    const after = await pos();
    expect(after.h, "the composer grew and took room from the transcript").toBeLessThan(reading.h);
    expect(Math.abs(after.top - reading.top), `the reading position: ${reading.top} then ${after.top}`).toBeLessThanOrEqual(1);
  });

  test("B3: sending from the empty page lands on a gallery conversation showing the sent text and its reply", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-empty");
    await composer(page).fill("Find me remote roles");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/ui-gallery\/agent\?.*t=harness-new-/, { timeout: 10_000 });
    expect(page.url(), "a plain query string, no escaped ampersand").not.toContain("&amp;");
    const transcript = page.locator('[data-agent="transcript"]');
    await expect(transcript.getByText("Find me remote roles")).toBeVisible({ timeout: 10_000 });
    await expect(transcript.getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
  });

  test("B3: New conversation lands on a gallery conversation that shows itself, and a send there shows its text and reply", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-conversation");
    await page.getByRole("button", { name: "New conversation" }).click();
    await page.waitForURL(/\/ui-gallery\/agent\?.*t=harness-new-/, { timeout: 10_000 });
    expect(page.url()).not.toContain("&amp;");
    await composer(page).fill("Which roles fit?");
    await page.keyboard.press("Enter");
    const transcript = page.locator('[data-agent="transcript"]');
    await expect(transcript.getByText("Which roles fit?")).toBeVisible({ timeout: 10_000 });
    await expect(transcript.getByText("Acme fits you best.")).toBeVisible({ timeout: 10_000 });
  });
});

/**
 * The boxes of a toggle and of its siblings (its row of controls), by position, against the row's own box (so a page
 * that scrolls to show the pressed control, or content that changes elsewhere, is not counted), to a tenth of a pixel.
 */
const toggleBoxes = (toggle: Locator) =>
  toggle.evaluate((t) => {
    const row = t.parentElement!;
    const o = row.getBoundingClientRect();
    return [`row ${o.width.toFixed(1)}x${o.height.toFixed(1)}`, ...[...row.children].map((el, i) => {
      const r = el.getBoundingClientRect();
      return `${i}${el === t ? " (the toggle)" : ""} ${(r.left - o.left).toFixed(1)},${(r.top - o.top).toFixed(1)} ${r.width.toFixed(1)}x${r.height.toFixed(1)}`;
    })];
  });

for (const width of [320, 375, 390, 768, 1440]) {
  test(`funnel stage names fit with the checkmark reserved and shown at ${width} @size`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "agent-page-funnel-diagnostic");
    if (width < 1100) {
      await page.locator('[data-agent="pane-switch"]').getByRole("radio", { name: /^Workspace/ }).click();
      await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
    }
    const tiles = page.locator(".native-funnel__kpi");
    const target = tiles.filter({ hasText: "Interviewing" });
    await expect(target).toBeVisible();
    await target.scrollIntoViewIfNeeded();
    const label = target.getByText("Interviewing", { exact: true });
    const before = await target.boundingBox();
    for (const pressed of [false, true]) {
      if (pressed) await target.click();
      await expect(target).toHaveAttribute("aria-pressed", String(pressed));
      await expect(target.locator("[data-pressed-mark]")).toHaveCount(pressed ? 1 : 0);
      await expect(label).toBeInViewport({ ratio: 0.999 });
      // The button may clip a child while the page and the button itself still fit.
      expect(await tiles.evaluateAll((buttons) => buttons.flatMap((button) =>
        [...button.querySelectorAll(".astryx-text")].filter((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length !== 1 || el.scrollWidth > el.clientWidth + 1;
        }).map((el) => el.textContent)
      ))).toEqual([]);
      const after = await target.boundingBox();
      expect(after!.width).toBe(before!.width);
      expect(after!.height).toBe(before!.height);
    }
  });
}

test.describe("fix round 2: pressed toggles keep their size (B1)", () => {
  const RENDERERS = [
    { name: "TradeoffMatrix", state: "agent-page-tradeoff-matrix", scope: '[data-agent="workspace"]', pane: "workspace" },
    { name: "Funnel", state: "agent-page-funnel-diagnostic", scope: '[data-agent="workspace"]', pane: "workspace" },
    { name: "IntakeQuestions", state: "agent-page-chat-cards", scope: '[data-agent="transcript"]', pane: "chat" },
  ] as const;
  for (const width of [1440, 390] as const) {
    for (const r of RENDERERS) {
      test(`B1: ${r.name} at ${width}: pressing each toggle moves neither it nor its neighbours`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, r.state);
        if (width === 390 && r.pane === "workspace") {
          await page.locator('[data-agent="pane-switch"]').getByRole("radio", { name: /^Workspace/ }).click();
          await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
        }
        const scope = page.locator(r.scope).first();
        const toggles = scope.locator("button[aria-pressed]");
        await expect(toggles.first()).toBeVisible();
        const count = await toggles.count();
        expect(count).toBeGreaterThan(0);
        for (let i = 0; i < count; i++) {
          const t = toggles.nth(i);
          if (!(await t.isVisible()) || (await t.getAttribute("aria-disabled")) === "true") continue;
          await t.scrollIntoViewIfNeeded();
          await page.mouse.move(0, 0);
          const before = await toggleBoxes(t);
          const was = await t.getAttribute("aria-pressed");
          await t.click();
          await expect(t).not.toHaveAttribute("aria-pressed", was ?? "");
          await page.mouse.move(0, 0);
          await page.waitForTimeout(150);
          expect(await toggleBoxes(t), `toggle ${i} pressed`).toEqual(before);
          await t.click();
          await page.mouse.move(0, 0);
          await page.waitForTimeout(150);
          expect(await toggleBoxes(t), `toggle ${i} released`).toEqual(before);
        }
      });
    }

    test(`B1: ShortlistQueue at ${width}: Select to compare moves neither it nor its neighbours`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      // The stored variant 1 surface that holds a ShortlistQueue (surface replay is on for this server).
      await page.goto("/ui-gallery/surface-replay");
      await expect(page.locator('[data-surface-replay-enabled="yes"]')).toBeAttached();
      const names = await page.locator("main li code").allTextContents();
      let found = false;
      for (const name of names.filter((n) => n.startsWith("v1/"))) {
        await page.goto(`/ui-gallery/surface-replay?surface=${encodeURIComponent(name.trim())}`);
        if ((await page.getByRole("button", { name: /^Select to compare/ }).count()) > 0) {
          found = true;
          break;
        }
      }
      expect(found, "a stored surface with a ShortlistQueue").toBe(true);
      // Held by position: its name changes once it is pressed.
      const index = await page.locator("main button[aria-pressed]").evaluateAll((bs) => bs.findIndex((b) => /^Select to compare/.test(b.getAttribute("aria-label") ?? "")));
      const toggle = page.locator("main button[aria-pressed]").nth(index);
      await toggle.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      const before = await toggleBoxes(toggle);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      await page.mouse.move(0, 0);
      await page.waitForTimeout(150);
      expect(await toggleBoxes(toggle), "pressed").toEqual(before);
    });
  }
});

// Task 10 fix round 3 (B4): at the bottom of the transcript, a composer that grows to seven lines as the person types
// them (Shift+Enter, one resize per line) leaves the reader at the bottom, at every layout width. (Filling the box in one
// step resizes once and was already anchored; typing line by line was not: 56px short in the long state at 1440.)
test.describe("fix round 3: at the bottom, a growing composer keeps the reader at the bottom (B4)", () => {
  for (const width of [1440, 1100, 390] as const) {
    for (const state of ["agent-page-long", "agent-page-conversation"] as const) {
      test(`B4: ${state} at ${width}${width === 390 ? " @size" : ""}`, async ({ page }) => {
        if (!isTouch()) await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        else test.skip(width !== 390, "the touch project is a phone");
        await open(page, state);
        const transcript = page.locator('[data-agent="transcript"]');
        await transcript.evaluate((el) => void (el.scrollTop = el.scrollHeight));
        await page.waitForTimeout(200);
        const box = composer(page);
        await box.click();
        const lines = ["one", "two", "three", "four", "five", "six", "seven"];
        for (const [i, w] of lines.entries()) {
          await page.keyboard.type(w);
          if (i < lines.length - 1) await page.keyboard.press("Shift+Enter");
        }
        await page.waitForTimeout(800);
        const gap = await transcript.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
        expect(gap, "the transcript is at its end: nothing of the last item below the fold").toBeLessThanOrEqual(1);
      });
    }
  }
});

// Task 10 fix round 3 (B1): at 390 a job row's Shortlist toggle stays under the finger. Pressing it reloads the
// workspace. The gallery's reload stand-in answered every reload as a failure, so "The workspace could not be loaded."
// with Retry appeared in the pane's header, wrapped onto a new line and pushed the rows down 52 to 84px. Fix round 4
// (B1, ruling): the reload reads the state's workspace back, as a successful reload does in production; no room is
// reserved for the status line.
test.describe("fix round 3: a pressed job row toggle stays where it was pressed (B1)", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const state of ["agent-page-pane-workspace", "agent-page-tradeoff-matrix"] as const) {
      test(`B1: ${state} at 390, ${mode} @size`, async ({ page }) => {
        if (!isTouch()) await page.setViewportSize({ width: 390, height: 844 });
        await page.context().addCookies([{ name: "rolefit-theme", value: mode, url: test.info().project.use.baseURL! }]);
        await page.emulateMedia({ colorScheme: mode });
        await open(page, state);
        const sw = page.locator('[data-agent="pane-switch"]');
        await press(page, sw.getByRole("radio", { name: /^Workspace/ }));
        await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
        const toggle = page.locator('[data-agent="workspace"]').getByRole("button", { name: /^Shortlist/ }).first();
        await toggle.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        const before = await toggle.boundingBox();
        await press(page, toggle);
        await page.waitForTimeout(1_000);
        const after = await toggle.boundingBox();
        expect(after, "the toggle is still there").not.toBeNull();
        const at = (b: { x: number; y: number; width: number; height: number } | null) => b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
        expect(at(after), "the pressed toggle's box in the viewport, 1s after the press").toEqual(at(before));
      });
    }
  }
});

// Fix round 4 (B1): a failed reload (?fail=1: the send fails, and the reload at the turn's end fails too) puts its
// message and Retry in the pane header's row, between the title and Hide, with no row reserved for it. At 1440 and
// 1100 it fits there, so the rows below do not move; at phone width it wraps and moves them by its height (a known
// limit, recorded for the owner). Tab order follows what is drawn: Retry, then Hide.
test.describe("fix round 4: a failed reload's message sits in the header's row (B1)", () => {
  const failedReload = async (page: Page) => {
    await composer(page).fill("Which roles fit?");
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-agent="workspace"]').getByText("The workspace could not be loaded.")).toBeAttached({ timeout: 10_000 });
    await page.waitForTimeout(500);
  };
  const box = async (l: Locator) => {
    const b = await l.boundingBox();
    if (!b) throw new Error("no box");
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
  };
  const header = (page: Page) => page.locator('[data-agent="workspace"] [data-workspace-part="header"]');
  const retry = (page: Page) => header(page).getByRole("button", { name: "Retry" });
  const hide = (page: Page) => header(page).getByRole("button", { name: "Hide", exact: true });

  for (const width of [1440, 1100]) {
    test(`B1: at ${width}, the message and Retry share the header's row, and the rows below stay put @size`, async ({ page }) => {
      test.skip(isTouch(), "a desktop width");
      await page.setViewportSize({ width, height: 900 });
      await open(page, "agent-page-pane-workspace", "&fail=1");
      const row = page.locator('[data-agent="workspace"]').getByRole("button", { name: /^Shortlist/ }).first();
      const before = await box(row);
      const headerBefore = await box(header(page));
      await failedReload(page);
      const [r, h, t] = await Promise.all([box(retry(page)), box(hide(page)), box(header(page).locator('[data-workspace-part="title"]'))]);
      const mid = (b: { y: number; h: number }) => b.y + b.h / 2;
      expect(Math.abs(mid(r) - mid(h)), "Retry and Hide on one line").toBeLessThanOrEqual(2);
      expect(Math.abs(mid(t) - mid(h)), "the title on that line too").toBeLessThanOrEqual(2);
      expect(r.x, "Retry drawn before Hide").toBeLessThan(h.x);
      expect(await box(header(page)), "the header keeps its size").toEqual(headerBefore);
      expect(await box(row), "the rows below do not move").toEqual(before);
    });
  }

  for (const width of [1440, 390]) {
    test(`B1: at ${width}, Tab goes from Retry to Hide, the order they are drawn in @size`, async ({ page }) => {
      if (!isTouch()) await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      else test.skip(width !== 390, "the touch project is a phone");
      await open(page, "agent-page-pane-workspace", "&fail=1");
      await failedReload(page);
      if (width === 390) {
        await press(page, page.locator('[data-agent="pane-switch"]').getByRole("radio", { name: /^Workspace/ }));
        await expect.poll(async () => (await paneGeometry(page)).ws.inView).toBe(true);
        await page.waitForTimeout(300);
      }
      const [r, h] = await Promise.all([box(retry(page)), box(hide(page))]);
      const drawnFirst = r.y + r.h <= h.y || (Math.abs(r.y - h.y) < r.h && r.x < h.x) ? "Retry" : "Hide";
      expect(drawnFirst, `drawn order (Retry ${JSON.stringify(r)}, Hide ${JSON.stringify(h)})`).toBe("Retry");
      await retry(page).focus();
      await page.keyboard.press("Tab");
      await expect(hide(page), "Tab from Retry reaches Hide next").toBeFocused();
    });
  }
});


// ---------------------------------------------------------------------------------------------------------------
// Task 11: the sandbox kit. A code view is a sandboxed srcdoc iframe with its own document, which cannot read the page's
// variables: the kit ships both palette-built token blocks and the host sends the resolved mode (init, then a theme
// message). Playwright can evaluate inside the frame, so the fill and the data colours are read where they are drawn.

const SANDBOX_STATES = ["agent-page-code-chart", "agent-page-visual-pivot", "agent-page-workspace-code", "agent-page-ask-pending", "agent-page-code-kit"] as const;
const hexOf = (value: string) => {
  const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}` : value.trim().toLowerCase();
};

/** The page's first code view's document, once its kit has taken the page's mode. */
async function sandboxDocument(page: Page, mode: "light" | "dark") {
  const handle = await page.locator("iframe[data-sandbox-frame]").first().elementHandle({ timeout: 10_000 });
  const frame = await handle!.contentFrame();
  expect(frame, "the code view's frame").not.toBeNull();
  await frame!.waitForFunction((m) => document.documentElement.getAttribute("data-theme") === m && document.readyState !== "loading", mode, { timeout: 10_000 });
  return { handle: handle!, frame: frame! };
}

/**
 * A code view has drawn and stopped moving: its fonts are in, no animation or transition that ends is running, and its
 * document has been the same size for six reads in a row, 30 ms apart (the host sizes the frame to its content, which
 * lays the view out again). A condition in place of a fixed wait (Task M fix round 1, C3). The reads are on a timer and
 * not on animation frames: at 320 the workspace's frame is beside the viewport, and Chromium gives a frame that is off
 * screen no animation frames, so a condition polled on them would never be asked.
 */
async function frameSettled(frame: Frame) {
  await frame.evaluate(() => {
    delete (window as unknown as { __settled?: unknown }).__settled;
  });
  await frame.waitForFunction(
    () => {
      const w = window as unknown as { __settled?: { size: string; reads: number } };
      const size = [document.documentElement.scrollWidth, document.documentElement.scrollHeight, window.innerWidth, window.innerHeight].join("x");
      const moving = document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity);
      const state = (w.__settled ??= { size, reads: 0 });
      if (moving || document.fonts.status !== "loaded" || state.size !== size) {
        state.size = size;
        state.reads = 0;
        return false;
      }
      state.reads += 1;
      return state.reads >= 6;
    },
    undefined,
    { polling: 30, timeout: 10_000 },
  );
}

/** What a screenshot holds down each of the given columns (pixels across), as hex colours; read in a blank page's canvas. */
async function paintedColumns(page: Page, png: Buffer, xs: number[]): Promise<string[][]> {
  const bench = await page.context().newPage();
  try {
    return await bench.evaluate(
      async ([base64, columns]) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        return columns.map((x) => {
          const data = context.getImageData(Math.max(0, Math.min(bitmap.width - 1, Math.round(x))), 0, 1, bitmap.height).data;
          const column: string[] = [];
          for (let i = 0; i < data.length; i += 4) column.push(`#${[data[i], data[i + 1], data[i + 2]].map((n) => n.toString(16).padStart(2, "0")).join("")}`);
          return column;
        });
      },
      [png.toString("base64"), xs] as [string, number[]],
    );
  } finally {
    await bench.close();
  }
}

for (const mode of ["light", "dark"] as const) {
  const m = mode === "light" ? 0 : 1;
  test.describe(`Task 11: the sandbox kit in ${mode}`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    for (const state of SANDBOX_STATES) {
      test(`${state}: the frame's fill, inside and out, is the palette surface; the kit's colours are the palette's`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, state);
        const { handle, frame } = await sandboxDocument(page, mode);
        const outside = await handle.evaluate((el) => getComputedStyle(el).backgroundColor);
        expect(hexOf(outside), "the iframe element's fill").toBe(palette.surface[m]);
        const inside = await frame.evaluate(() => {
          const root = getComputedStyle(document.documentElement);
          const read = (n: string) => root.getPropertyValue(n).trim();
          return { body: getComputedStyle(document.body).backgroundColor, tokens: Object.fromEntries(["--bg-surface", "--accent-solid", "--text-on-accent", "--chart-stage", "--chart-good", "--chart-bad", "--chart-amber", "--chart-violet", "--chart-muted", "--focus-ring"].map((n) => [n, read(n).toLowerCase()])) };
        });
        expect(hexOf(inside.body), "the document's own fill").toBe(palette.surface[m]);
        expect(inside.tokens).toEqual({
          "--bg-surface": palette.surface[m], "--accent-solid": palette.main[m], "--text-on-accent": palette.onMain[m],
          "--chart-stage": palette.data4[m], "--chart-good": palette.data2[m], "--chart-bad": palette.data5[m], "--chart-amber": palette.data3[m],
          "--chart-violet": palette.data1[m], "--chart-muted": palette.data6[m], "--focus-ring": palette.focus[m],
        });
      });

      test(`${state}: no console error and no off-palette colour on the page, the reading sweep passes`, async ({ page }) => {
        const seen = watchConsole(page);
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, state);
        await sandboxDocument(page, mode);
        await page.waitForTimeout(450);
        expect(await offPaletteColours(page, m), "palette").toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, "reading").toEqual([]);
        expect(reading.unassessed, "text over a background-image").toEqual([]);
        expect(seen.errors, "console errors").toEqual([]);
        await expectOnlyFrameCspNoise(page, seen);
      });
    }

    // The kit view: every class the kit's stylesheet defines is drawn in the frame, and the frame passes the same sweeps
    // as the page (the page's own sweep cannot see inside a frame).
    test("agent-page-code-kit: every class of the kit's stylesheet is drawn, and the frame has no off-palette colour and no unreadable text", async ({ page }) => {
      const seen = watchConsole(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-code-kit");
      const { frame } = await sandboxDocument(page, mode);
      await frameSettled(frame);
      const sweeps = async (state: string) => {
        await frameSettled(frame);
        // Every colour in the frame is the palette's: no entry is let through for the browser's own grey on a range
        // input any more, because the kit draws the track itself (Task M fix round 1, C1 and C2).
        expect(await offPaletteColours(frame, m), `${state}: palette, inside the frame`).toEqual([]);
        const reading = await unreadableText(frame);
        expect(reading.failures, `${state}: reading, inside the frame`).toEqual([]);
        expect(reading.unassessed, `${state}: text over a background-image, inside the frame`).toEqual([]);
        return reading.read;
      };
      // jb-active is on an open select's option only: open the first select and move down once.
      await frame.locator("jb-select button, jb-select [role=combobox]").first().click();
      await page.keyboard.press("ArrowDown");
      // The open list is swept as it stands (it was closed before the sweep ran: fix round 1, C3).
      const active = frame.locator(".jb-select__option.jb-active");
      await expect(active).toHaveCount(1);
      await expect(active).toBeVisible();
      expect(await frame.locator(".jb-select__option").count(), "the open list's options").toBe(3);
      for (const option of await frame.locator(".jb-select__option").all()) await expect(option).toBeVisible();
      const readOpen = await sweeps("the select open");
      const classes = [...new Set([...KIT_CSS.matchAll(/([^{}]+)\{/g)].flatMap((x) => [...x[1].matchAll(/\.([A-Za-z_][\w-]*)/g)].map((y) => y[1])))];
      // jb-chart-probe: a measuring element the kit removes at once. (jb-chart-ring is drawn by the donut with nothing
      // in it, below.)
      const missing = await frame.evaluate((names) => names.filter((n) => n !== "jb-chart-probe" && !document.querySelector("." + n)), classes);
      expect(missing, "kit classes drawn nowhere in the frame").toEqual([]);
      await page.keyboard.press("Escape");
      await expect(frame.locator(".jb-select__option.jb-active")).toHaveCount(0);
      const readClosed = await sweeps("the select closed");
      expect(readClosed, "the sweep read the frame's text").toBeGreaterThan(40);
      expect(readOpen, "with the list open the sweep read its options too").toBeGreaterThan(readClosed);
      expect(seen.errors, "console errors").toEqual([]);
      await expectOnlyFrameCspNoise(page, seen);
    });

    test("agent-page-code-kit: the meters are filled to their value, and the donut shows its total", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-code-kit");
      const { frame } = await sandboxDocument(page, mode);
      await frameSettled(frame);
      const fills = await frame.evaluate(() => [...document.querySelectorAll<HTMLElement>(".jb-meter__fill")].map((f) => ({ want: Number(f.dataset.fill), got: Math.round((f.getBoundingClientRect().width / (f.parentElement as HTMLElement).getBoundingClientRect().width) * 100) })));
      expect(fills.length).toBeGreaterThanOrEqual(2);
      for (const f of fills) expect(Math.abs(f.got - f.want), `meter ${f.want}`).toBeLessThanOrEqual(1);
      expect(await frame.locator("svg.jb-chart text").count(), "the charts drew labels").toBeGreaterThan(5);
      // The donut's own total, in its hole: the sum of its points (any five texts in any chart passed before: fix round 1, C3).
      const total = frame.locator("#c-ring svg.jb-chart text.jb-chart-total");
      await expect(total).toHaveCount(1);
      await total.scrollIntoViewIfNeeded();
      await expect(total).toBeVisible();
      await expect(total).toHaveText(String(KIT_POINTS.reduce((sum, point) => sum + point.value, 0)));
      expect(await frame.locator("#c-ring svg.jb-chart path.jb-chart-mark").count(), "one slice for each point").toBe(KIT_POINTS.length);
      const placed = await frame.locator("#c-ring svg.jb-chart").evaluate((svg) => {
        const slices = [...svg.querySelectorAll(".jb-chart-mark")].map((slice) => slice.getBoundingClientRect());
        const ring = { left: Math.min(...slices.map((b) => b.left)), right: Math.max(...slices.map((b) => b.right)), top: Math.min(...slices.map((b) => b.top)), bottom: Math.max(...slices.map((b) => b.bottom)) };
        const t = svg.querySelector(".jb-chart-total")!.getBoundingClientRect();
        return { fill: getComputedStyle(svg.querySelector(".jb-chart-total")!).fill, across: Math.abs((ring.left + ring.right) / 2 - (t.left + t.width / 2)), down: Math.abs((ring.top + ring.bottom) / 2 - (t.top + t.height / 2)), height: t.height };
      });
      expect(hexOf(placed.fill), "the total's ink").toBe(palette.text[m]);
      expect(placed.across, "the total is in the middle of the ring, across").toBeLessThanOrEqual(2);
      expect(placed.down, "the total is in the middle of the ring, down").toBeLessThanOrEqual(placed.height);
    });

    // Fix round 1, B6: a donut whose values total zero has no slice to draw, so the kit draws a faint whole ring and
    // the total, 0, in its middle. This reads the two parts themselves.
    test("agent-page-code-kit: a donut whose values total zero draws its ring and its total, 0, in the palette's colours", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-code-kit");
      const { frame } = await sandboxDocument(page, mode);
      const chart = frame.locator("#c-ring-empty svg.jb-chart");
      await expect(chart).toHaveCount(1);
      const ring = chart.locator("circle.jb-chart-ring");
      const total = chart.locator("text.jb-chart-total");
      await ring.scrollIntoViewIfNeeded();
      await expect(ring).toBeVisible();
      await expect(total).toBeVisible();
      await expect(total).toHaveText("0");
      await expect(chart.locator("path.jb-chart-mark"), "a donut with nothing in it has no slice").toHaveCount(0);
      const drawn = await chart.evaluate((svg) => {
        const ring = svg.querySelector(".jb-chart-ring") as SVGCircleElement;
        const total = svg.querySelector(".jb-chart-total") as SVGTextElement;
        const r = ring.getBoundingClientRect();
        const t = total.getBoundingClientRect();
        const rs = getComputedStyle(ring);
        return {
          ring: { stroke: rs.stroke, fill: rs.fill, width: Number.parseFloat(rs.strokeWidth), opacity: Number(rs.opacity), box: [Math.round(r.width), Math.round(r.height)] },
          total: { fill: getComputedStyle(total).fill, box: [Math.round(t.width), Math.round(t.height)] },
          // The total sits in the ring's hole: its centre is the ring's centre, to within the text's own height.
          offCentre: [Math.abs(r.left + r.width / 2 - (t.left + t.width / 2)), Math.abs(r.top + r.height / 2 - (t.top + t.height / 2))],
        };
      });
      expect(hexOf(drawn.ring.stroke), "the ring's stroke").toBe(palette.data6[m]);
      expect(drawn.ring.fill, "the ring is a stroke, not a disc").toBe("none");
      expect(drawn.ring.width, "the ring's stroke width").toBeGreaterThan(8);
      expect(drawn.ring.opacity, "the ring is faint, and there").toBeGreaterThan(0.2);
      expect(Math.min(...drawn.ring.box), "the ring's size").toBeGreaterThan(60);
      expect(hexOf(drawn.total.fill), "the total's ink").toBe(palette.text[m]);
      expect(Math.min(...drawn.total.box), "the total's size").toBeGreaterThan(4);
      expect(drawn.offCentre[0], "the total is in the middle of the ring, across").toBeLessThanOrEqual(2);
      expect(drawn.offCentre[1], "the total is in the middle of the ring, down").toBeLessThanOrEqual(drawn.total.box[1]);
      // (The frame-wide palette sweep in the test above reads every svg part's stroke and fill, this ring and total
      // among them, and that test now fails if no ring is drawn.)
    });

    // Fix round 1, C2: a range input and a textarea a view wrote itself, with no class of the kit's, were drawn in the
    // browser's own look: in dark a grey track at 1.4:1 on the surface, and the browser's blue focus ring on the
    // textarea. The kit draws both from its tokens now, each named inside :where(), so whatever a view wrote for its
    // own element still wins. The track and the thumb are read from a screenshot of each input: what is painted.
    test("agent-page-code-kit: a range input and a textarea the view wrote itself are drawn in the kit's colours, and the view's own rules for them win", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-code-kit");
      const { frame } = await sandboxDocument(page, mode);
      await frameSettled(frame);
      const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
      const css = (hex: string) => `rgb(${channels(hex).join(", ")})`;
      const near = (a: string, b: string) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]) <= 2);
      /** The rows of a column painted in a colour: how many, and where their middle is. */
      const run = (column: string[], colour: string) => {
        const rows = column.flatMap((c, y) => (near(c, colour) ? [y] : []));
        return { length: rows.length, middle: rows.length > 0 ? (rows[0] + rows[rows.length - 1] + 1) / 2 : -1 };
      };
      const luminance = (hex: string) => {
        const [r, g, b] = channels(hex).map((n) => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
      const track = palette.fieldBorder[m];
      const thumb = palette.focus[m];

      const RANGES = [
        { name: "the bare range input", selector: "#k-range", height: 16 },
        // The view gave this one the height of a touch target; the kit's own height did not override it.
        { name: "the range input the view sized", selector: ".kit-own-range", height: 44 },
        { name: "jb-slider's own input", selector: ".jb-slider__input", height: 44 },
      ];
      for (const { name, selector, height } of RANGES) {
        const input = frame.locator(selector).first();
        await input.scrollIntoViewIfNeeded();
        const at = await input.evaluate((el) => {
          const i = el as HTMLInputElement;
          const box = i.getBoundingClientRect();
          const s = getComputedStyle(i);
          return { fraction: (Number(i.value) - Number(i.min)) / (Number(i.max) - Number(i.min)), width: box.width, height: box.height, fill: s.backgroundColor, appearance: s.appearance };
        });
        expect(at.fill, `${name}: the browser's own fill behind the track is gone`).toBe("rgba(0, 0, 0, 0)");
        expect(at.appearance, `${name}: not the browser's look`).toBe("none");
        expect(at.height, `${name}: its height`).toBe(height);
        // The thumb is 16px across and travels the box's width less its own.
        const centre = 8 + at.fraction * (at.width - 16);
        const [before, onThumb, after] = await paintedColumns(page, await input.screenshot(), [centre / 2, centre, (centre + at.width) / 2]);
        const backdrop = before[0];
        expect(Object.values(palette).some((pair) => near(pair[m], backdrop)), `${name}: what is behind it (${backdrop}) is a palette colour`).toBe(true);
        for (const [where, column] of [["before the thumb", before], ["after the thumb", after]] as const) {
          const drawn = run(column, track);
          const seen = [...new Set(column)].join(" ");
          expect(drawn.length, `${name}: the track ${where} is 4px of the field border colour ${track} (painted: ${seen})`).toBeGreaterThanOrEqual(3);
          expect(drawn.length, `${name}: the track ${where} is 4px tall (painted: ${seen})`).toBeLessThanOrEqual(5);
          expect(Math.abs(drawn.middle - at.height / 2), `${name}: the track ${where} is in the middle of its box`).toBeLessThanOrEqual(1);
          expect(column.filter((c) => !near(c, track) && !near(c, backdrop)).length, `${name}: nothing but the track is painted ${where}, an edge aside (painted: ${seen})`).toBeLessThanOrEqual(2);
        }
        const knob = run(onThumb, thumb);
        expect(knob.length, `${name}: the thumb is 16px of the interaction colour ${thumb} (painted: ${[...new Set(onThumb)].join(" ")})`).toBeGreaterThanOrEqual(14);
        expect(knob.length, `${name}: the thumb is 16px tall`).toBeLessThanOrEqual(16);
        expect(Math.abs(knob.middle - at.height / 2), `${name}: the thumb is in the middle of its box`).toBeLessThanOrEqual(1);
        expect(contrast(track, backdrop), `${name}: the track against what is behind it`).toBeGreaterThanOrEqual(3);
        expect(contrast(thumb, backdrop), `${name}: the thumb against what is behind it`).toBeGreaterThanOrEqual(3);
      }

      const areas = await frame.evaluate(() => {
        const read = (selector: string) => {
          const s = getComputedStyle(document.querySelector(selector)!);
          return { fill: s.backgroundColor, ink: s.color, border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, radius: s.borderTopLeftRadius, padding: `${s.paddingTop} ${s.paddingLeft}`, family: s.fontFamily, size: s.fontSize };
        };
        return { bare: read("#k-notes"), own: read(".kit-own-area"), body: getComputedStyle(document.body).fontFamily };
      });
      const kitArea = { fill: css(palette.surface[m]), ink: css(palette.text[m]), border: `1px solid ${css(palette.fieldBorder[m])}`, radius: "10px", padding: "8px 12px", family: areas.body, size: "14px" };
      expect(areas.bare, "a bare textarea: the kit's fill, ink, border, radius, padding and type").toEqual(kitArea);
      // The view's rule for its own textarea (a border in the link colour, a card's radius) wins; what it did not write is the kit's.
      expect(areas.own, "the textarea the view styled").toEqual({ ...kitArea, border: `1px solid ${css(palette.link[m])}`, radius: "18px" });

      // Focus from the keyboard: the kit's ring (2px, solid, the interaction colour), not the browser's `outline: auto`.
      for (const selector of ["#k-notes", "#k-range"]) {
        const control = frame.locator(selector);
        await control.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        await expect(control).toBeFocused();
        const ring = await control.evaluate((el) => {
          const s = getComputedStyle(el);
          return { visible: el.matches(":focus-visible"), ring: `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`, offset: s.outlineOffset };
        });
        expect(ring, `${selector} focused from the keyboard`).toEqual({ visible: true, ring: `2px solid ${css(thumb)}`, offset: "2px" });
      }
      expect(await offPaletteColours(frame, m), "palette, with a range input focused").toEqual([]);
    });

    test("agent-page-ask-pending: the view's own Send is not a main-fill action, so the composer's is the only one; Dismiss is readable", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-ask-pending");
      const pending = page.locator("[data-sandbox-ask]");
      await expect(pending).toBeVisible();
      await page.waitForTimeout(450);
      const fills = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button")].filter((b) => b.getClientRects().length > 0).map((b) => ({ name: b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "", fill: getComputedStyle(b).backgroundColor })));
      const main = fills.filter((f) => hexOf(f.fill) === palette.main[m]);
      expect(main.map((f) => f.name), "main-fill actions on the view").toHaveLength(1);
      expect(main[0].name).toMatch(/send/i);
      expect(main[0].name).not.toMatch(/^Send: /);
      await expect(pending.getByRole("button", { name: /^Send: / })).toBeVisible();
      await expect(pending.getByRole("button", { name: /^Dismiss: / })).toBeVisible();
    });
  });
}

test.describe("Task 11: the frame follows the page's mode without a remount", () => {
  test("under System, the OS flipping to dark changes the frame's tokens and fill in the same document", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "rolefit-theme", value: "system", url: baseURL! }]);
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "agent-page-code-chart");
    const { handle, frame } = await sandboxDocument(page, "light");
    await frame.evaluate(() => { (window as unknown as { __marker: number }).__marker = 7; });
    expect(hexOf(await handle.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(palette.surface[0]);
    await page.emulateMedia({ colorScheme: "dark" });
    await frame.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", undefined, { timeout: 10_000 });
    await expect.poll(async () => hexOf(await handle.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(palette.surface[1]);
    expect(await frame.evaluate(() => (window as unknown as { __marker?: number }).__marker), "the same document, not a remount").toBe(7);
    expect(hexOf(await frame.evaluate(() => getComputedStyle(document.body).backgroundColor))).toBe(palette.surface[1]);
    expect(await frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--chart-stage").trim().toLowerCase())).toBe(palette.data4[1]);
  });
});

// Fix round 1 (B1, B3).
for (const mode of ["light", "dark"] as const) {
  test.describe(`Task 11 fix round 1 in ${mode}`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    // B1: at 320 the frame's own document did not scroll sideways only by luck of the fixture: the comparison view's
    // grid asked for 14rem columns in a 190px column. Every gallery code view fits at 320.
    for (const state of SANDBOX_STATES) {
      test(`B1: ${state} at 320: the frame's document does not scroll sideways`, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 900 });
        await open(page, state);
        const { frame } = await sandboxDocument(page, mode);
        await frameSettled(frame);
        const { scrollWidth, clientWidth } = await frame.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
        const wide = await frame.evaluate((w) => [...document.querySelectorAll("body *")].filter((el) => !el.closest(".jb-sr-only") && el.getBoundingClientRect().right > w + 0.5).slice(0, 6).map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? ""}`), clientWidth);
        expect(scrollWidth, `the frame document's scrollWidth (wider than ${clientWidth}: ${wide.join(", ")})`).toBeLessThanOrEqual(clientWidth);
      });
    }

    // B3: focus never falls to the body when the pending ask goes away.
    test("B3: after Dismiss with the keyboard, focus is in the view's frame, not the body", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-ask-pending");
      await sandboxDocument(page, mode);
      const pending = page.locator("[data-sandbox-ask]");
      await expect(pending).toBeVisible();
      await page.waitForTimeout(900); // the ask is armed
      const dismiss = pending.getByRole("button", { name: /^Dismiss: / });
      await dismiss.focus();
      await page.keyboard.press("Enter");
      await expect(pending).toHaveCount(0);
      expect(await focusIsReal(page), "focus is on something").toBe(true);
      expect(await page.evaluate(() => document.activeElement?.matches("iframe[data-sandbox-frame]") ?? false), "focus is on the view's frame").toBe(true);
    });

    test("B3: after Send with the keyboard, focus is not the body", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "agent-page-ask-pending");
      await sandboxDocument(page, mode);
      const pending = page.locator("[data-sandbox-ask]");
      await expect(pending).toBeVisible();
      await page.waitForTimeout(900);
      const send = pending.getByRole("button", { name: /^Send: / });
      await send.focus();
      await page.keyboard.press("Enter");
      await expect(pending).toHaveCount(0);
      await page.waitForTimeout(400);
      expect(await focusIsReal(page), "focus is on something").toBe(true);
    });
  });
}
