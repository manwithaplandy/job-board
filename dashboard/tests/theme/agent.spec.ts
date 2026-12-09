import { expect, test, type Locator, type Page } from "@playwright/test";
import { AGENT_HARNESS_STATES, APPROVAL_TITLE, LONG_TOKEN } from "../../components/agent/agentPageFixtureStates";
import { palette } from "../../themes/sunny/palette";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The agent page (Astryx plan Task 10): the production components with fixed threads, messages and workspaces at
// /ui-gallery/agent. A browser spec because jsdom cannot lay anything out (targets, overflow, the panes), cannot press
// real keys into an Astryx field, and cannot see where focus lands when a control goes away. Nothing here reaches a
// backend or a model: the harness's stubs (app/ui-gallery/agent/AgentHarnessStubs.tsx) answer the chat route with a
// streamed fixed reply, the upload route with an attached document, and record each request into
// [data-testid=agent-harness-posted]. ?fail=1 makes a send and an upload fail.

const URL = (state: string, extra = "") => `/ui-gallery/agent?state=${state}${extra}`;
type Posted = { url: string; body: unknown };
const posted = async (page: Page): Promise<Posted[]> => JSON.parse((await page.getByTestId("agent-harness-posted").textContent()) ?? "[]");
const sends = async (page: Page) => (await posted(page)).filter((p) => p.url === "/api/agent");
const isTouch = () => test.info().project.name === "touch";
const open = (page: Page, state: string, extra = "") => page.goto(URL(state, extra), { waitUntil: "networkidle" });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message" });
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
      // A link inside running text, and the view frames (Task 11's sandbox) are not this task's.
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

// The states each layout check runs on: the empty page, every message kind and renderer (long), a reply streaming,
// an approval waiting, a failed turn, and the workspace shown first below 1100px.
const LAYOUT_STATES = ["agent-page-empty", "agent-page-conversation", "agent-page-long", "agent-page-streaming", "agent-page-approval", "agent-page-failed", "agent-page-pane-workspace", "agent-page-workspace-tabs"] as const;

// ---------------------------------------------------------------------------------------------------------------
// The harness is a SERVER component composed as app/agent/page.tsx is: each state loads cold, in a production build.

test.describe("every state is served by the server-rendered harness without an error", () => {
  for (const state of AGENT_HARNESS_STATES) {
    for (const extra of state === "agent-page-conversation" || state === "agent-page-empty" ? ["", "&fail=1"] : [""]) {
      test(`${state}${extra}: 200, one h1, no error page, no console error`, async ({ page }) => {
        const errors: string[] = [];
        // A code view's sandboxed frame carries a CSP with the webrtc directive (lib/agent/surfaces/v3/document.ts,
        // Task 11's), which Chromium does not know yet and reports as an error; nothing else is let through.
        page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("Content-Security-Policy directive 'webrtc'")) errors.push(m.text()); });
        page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
        const response = await page.goto(URL(state, extra), { waitUntil: "networkidle" });
        expect(response?.status(), "HTTP status").toBe(200);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(page.getByText("Something went wrong")).toHaveCount(0);
        expect(errors, "console errors").toEqual([]);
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
        // A code view's sandboxed iframe paints its own fill (the sandbox frame, Task 11's); what is drawn inside the
        // frame is not this page's DOM. Everything else is swept.
        const offPalette = (await offPaletteColours(page, mode === "light" ? 0 : 1)).filter((f) => !f.startsWith("iframe."));
        expect(offPalette, `${state}: palette`).toEqual([]);
        const reading = await unreadableText(page);
        expect(reading.failures, `${state}: reading`).toEqual([]);
        expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
      };

      await open(page, "agent-page-conversation");
      await page.getByRole("button", { name: /^Worked through/ }).first().click();
      await sweeps("steps panel open");
      await page.getByRole("button", { name: /^Agent activity/ }).click();
      await sweeps("activity open");
      await page.getByRole("link", { name: "Compare Acme and Globex" }).hover();
      await expect(page.getByRole("tooltip")).toBeVisible();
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
      // No agent rule reads an old --chart-* variable. (The shared legacy ui.css's .rf-visual-bars still does: Task 13's.)
      const chartRules = await page.evaluate(() =>
        [...document.styleSheets]
          .flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText); } catch { return []; } })
          .filter((t) => t.includes("var(--chart-") && !t.startsWith(".rf-")),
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
          // Astryx's code block wraps its lines (pre-wrap): all of it shows, nothing scrolls or spills.
          preFits: pre ? pre.scrollWidth <= pre.clientWidth + 1 : null,
          tableFits: table ? table.closest("article")!.getBoundingClientRect().right <= box.right + 1 : null,
        };
      });
      expect(g.pageSw, "the page does not scroll sideways").toBeLessThanOrEqual(g.pageCw);
      expect(g.logSw, "the transcript does not scroll sideways").toBeLessThanOrEqual(g.logCw);
      expect(g.wider, "nothing reaches past the transcript").toEqual([]);
      expect(g.preFits, "the long code block shows all of its text inside its box").toBe(true);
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
    const link = page.getByRole("link", { name: "Compare Acme and Globex" });
    await link.focus();
    await expect(page.getByRole("tooltip")).toBeVisible();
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
    // The thread links go to /agent?t=…, which needs a sign-in: answer that navigation with the harness's own
    // render of another state, as a soft navigation of the same page.
    await page.route(/\/agent\?t=/, async (route) => {
      const response = await route.fetch({ url: new globalThis.URL(URL("agent-page-long"), route.request().url()).href });
      await route.fulfill({ response });
    });
    const link = page.getByRole("link", { name: "Compare Acme and Globex" });
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/agent\?t=/);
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
