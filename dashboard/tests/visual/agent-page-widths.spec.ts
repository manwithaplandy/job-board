import { expect, test, type Page } from "@playwright/test";
import { VISUAL_ROUTES } from "./routes";
import { assertRuntimeContracts } from "./runtime-contracts";
import { inlineSandboxView, screenshotSandboxView } from "./sandbox-view";
import { CODE_CHART_STAGES } from "../../components/agent/agentPageFixtureStates";

// The agent page across the width matrix (spec 08 S12, plan D10): 375 (a phone), 768 (a
// tablet, the list still above the chat), 1024 (the list beside the chat from 900), 1280
// and 1440 (the chat and the workspace pane side by side from 1100) and 2000 (the page wrap
// capped at 1440). ui-cohesion.spec.ts adds 390 and 1440 for every route. Only the agent
// page fixtures run here.
// Views live in the workspace pane beside the chat (spec 10 S10, S11; plan Task 1.9), never in
// the transcript. Each run checks the shared runtime contracts, then that the conversation
// list, the toolbar, the transcript, the composer and (from 1100px, for a state with a
// workspace) the workspace pane never overlap, that no view sits inside the transcript, that
// at 375 and 1440 no workspace element is wider than its panel, and that the page never
// scrolls sideways; then it takes a screenshot named <route id>-w<width>-<theme>.png
// (ui-cohesion uses -desktop-/-mobile-, so the names cannot collide). Below 1100px the pane
// off screen is inert, so a state whose checks act on a view starts on the workspace pane
// (its fixture's pane: "workspace").
// The workspace-* states are stored workspaces (plan Task 3.9): a tab's panel draws one view per
// element, native or stored. agent-page-workspace-legacy (Task 3.9) checks its LegacyView tab
// shown beside a native tab, which is marked.
// agent-page-workspace-tabs also checks its three tabs, the newest selected and the second
// marked; agent-page-workspace-long-tabs, at 375, that its ten tabs scroll sideways inside
// the tab list without the page scrolling, and that End moves focus to the tenth tab.
// agent-page-ask-pending (spec 08 S10.2) also checks that the pending ask shows its whole
// text (nothing clipped or scrolled sideways) and overlaps neither the view's header nor the
// composer.
// Fix wave I3: at the phone width, a state with a code view (a sandbox frame) also gets an
// element screenshot of that view frame, <route id>-w375-<theme>-view.png, taken after the
// frame is scrolled into view and its document has painted (sandbox-view.ts): the full-page
// screenshot shows a below-the-fold frame's box without its content.
// agent-page-ask-pending must have one.
// agent-page-code-chart (polish wave, item A) also checks the code view's kit bar chart: its
// SVG is not scaled (so its text renders at its CSS size), every label's box is the height
// its font size gives, and the six stage labels sit inside the chart and keep apart. It does
// so at the frame's own width, then at the frame widths 320, 768, 1000 and 1440 by setting
// the chart element's width inside the frame (the kit redraws the chart at each), after the
// screenshots.

const AUTHENTICATED_ONLY = process.env.VISUAL_SCOPE === "authenticated";
const THEMES = ["light", "dark"] as const;
const WIDTHS = [375, 768, 1024, 1280, 1440, 2000] as const;
const HEIGHT = 1000;
const STATES = [
  "agent-page-conversation",
  "agent-page-failed",
  "agent-page-steps-working",
  "agent-page-steps-done",
  "agent-page-steps-open",
  "agent-page-workspace-one",
  "agent-page-workspace-tabs",
  "agent-page-workspace-updating",
  "agent-page-workspace-degraded",
  "agent-page-workspace-code",
  "agent-page-pane-workspace",
  "agent-page-workspace-long-tabs",
  "agent-page-workspace-legacy",
  "agent-page-chat-cards",
  "agent-page-ask-pending",
  "agent-page-code-chart",
] as const;
type State = (typeof STATES)[number];

const REGIONS = ['nav[aria-label="Conversations"]', '[data-agent="toolbar"]', '[data-agent="transcript"]', '[data-agent="composer"]'] as const;

/** From this width the chat and the workspace pane show side by side (SPLIT_CANVAS_MEDIA). */
const SIDE_BY_SIDE_FROM = 1100;
/** The states with a workspace. conversation, failed, steps-working and chat-cards have none. */
const WITH_WORKSPACE: ReadonlySet<State> = new Set([
  "agent-page-steps-done",
  "agent-page-steps-open",
  "agent-page-workspace-one",
  "agent-page-workspace-tabs",
  "agent-page-workspace-updating",
  "agent-page-workspace-degraded",
  "agent-page-workspace-code",
  "agent-page-pane-workspace",
  "agent-page-workspace-long-tabs",
  "agent-page-workspace-legacy",
  "agent-page-ask-pending",
  "agent-page-code-chart",
]);
/** The widths at which no workspace element may be wider than its panel. */
const ELEMENT_FIT_WIDTHS: readonly number[] = [375, 1440];
/** Fix wave I3: the width whose code views also get an element screenshot. */
const PHONE_WIDTH = 375;

async function assertAgentLayout(page: Page, state: State, width: number) {
  const regions = WITH_WORKSPACE.has(state) && width >= SIDE_BY_SIDE_FROM ? [...REGIONS, 'aside[data-agent="workspace"]'] : [...REGIONS];
  const layout = await page.evaluate((selectors) => {
    const boxes = selectors.flatMap((selector) => {
      const element = document.querySelector(selector);
      if (!element) return [];
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return [];
      // Below 1100px the panes are a scrolling track that clips the pane off screen: only the part
      // of a region inside the track's box is on the page.
      const track = element.closest('[data-agent="panes"]');
      const clip = track && getComputedStyle(track).overflowX !== "visible" ? track.getBoundingClientRect() : null;
      const left = clip ? Math.max(rect.left, clip.left) : rect.left;
      const right = clip ? Math.min(rect.right, clip.right) : rect.right;
      return [{ selector, left, right, top: rect.top, bottom: rect.bottom, onScreen: right - left > 1 }];
    });
    const overlaps: string[] = [];
    const shown = boxes.filter((box) => box.onScreen);
    for (let i = 0; i < shown.length; i++) {
      for (let j = i + 1; j < shown.length; j++) {
        const a = shown[i];
        const b = shown[j];
        // One pixel of slack for borders that meet.
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (x > 1 && y > 1) overlaps.push(`${a.selector} overlaps ${b.selector}`);
      }
    }
    const list = document.querySelector('nav[aria-label="Conversations"]')?.getBoundingClientRect();
    const escapedTitles = [...document.querySelectorAll(".agent-threads__item")]
      .filter((item) => list && item.getBoundingClientRect().right > list.right + 1)
      .map((item) => item.textContent?.trim().slice(0, 60) ?? "");
    // Each workspace element against its own panel, panels hidden or not mounted aside.
    const wideElements = [...document.querySelectorAll<HTMLElement>('[role="tabpanel"]:not([hidden]) [data-workspace-element]')].flatMap((element) => {
      const panel = element.closest('[role="tabpanel"]')!.getBoundingClientRect();
      const own = element.getBoundingClientRect();
      return own.width > panel.width + 1 ? [`${element.dataset.elementId}: ${own.width}px in a ${panel.width}px panel`] : [];
    });
    return {
      found: boxes.map((box) => box.selector),
      overlaps,
      escapedTitles,
      viewsInTranscript: document.querySelectorAll('[data-agent="transcript"] [data-view]').length,
      workspace: document.querySelector('aside[data-agent="workspace"]') !== null,
      panelViews: document.querySelectorAll('[role="tabpanel"]:not([hidden]) [data-view]').length,
      panelElements: document.querySelectorAll('[role="tabpanel"]:not([hidden]) [data-workspace-element]').length,
      wideElements,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  }, regions);
  expect(layout.overlaps, `agent page regions overlap at ${width}px: ${JSON.stringify(layout)}`).toEqual([]);
  expect(layout.escapedTitles, "conversation titles wider than the list").toEqual([]);
  for (const selector of regions) {
    expect(layout.found, `${selector} is shown at ${width}px`).toContain(selector);
  }
  expect(layout.viewsInTranscript, `no view inside the transcript at ${width}px`).toBe(0);
  expect(layout.workspace, `${state} ${WITH_WORKSPACE.has(state) ? "has" : "has no"} workspace at ${width}px`).toBe(WITH_WORKSPACE.has(state));
  // The shown tab's panel draws one view per element, a native element's or a stored view's (the
  // updating state's pending tab and any preview sit outside it).
  if (WITH_WORKSPACE.has(state)) {
    expect(layout.panelElements, `${state} shows its tab's elements at ${width}px`).toBeGreaterThan(0);
    expect(layout.panelViews, `${state} draws each element of its tab at ${width}px`).toBe(layout.panelElements);
  }
  if (ELEMENT_FIT_WIDTHS.includes(width)) expect(layout.wideElements, `workspace elements wider than their panel at ${width}px`).toEqual([]);
  expect(layout.scrollWidth, `no horizontal page scroll at ${width}px`).toBeLessThanOrEqual(layout.clientWidth);
}

/** agent-page-workspace-legacy: the LegacyView tab shown, the native tab beside it marked. */
async function assertLegacyTabs(page: Page, width: number) {
  const tabs = page.getByRole("tablist", { name: "Workspace" }).getByRole("tab");
  await expect(tabs, `two tabs at ${width}px`).toHaveCount(2);
  for (const [i, selected] of [true, false].entries()) await expect(tabs.nth(i)).toHaveAttribute("aria-selected", String(selected));
  expect(await tabs.evaluateAll((all) => all.map((t) => t.querySelector(".agent-ws-dot") !== null)), `only the native tab is marked at ${width}px`).toEqual([false, true]);
  const shown = page.locator('[role="tabpanel"]:not([hidden])');
  await expect(shown.locator('[data-view][aria-label="View: Two strong matches"]'), `the legacy view is shown at ${width}px`).toHaveCount(1);
  await expect(shown.locator("[data-native-element]"), `no native element in the legacy tab at ${width}px`).toHaveCount(0);
}

/** agent-page-workspace-tabs: three tabs, the newest selected and only the second marked. */
async function assertWorkspaceTabs(page: Page, width: number) {
  const tabs = page.getByRole("tablist", { name: "Workspace" }).getByRole("tab");
  await expect(tabs, `three tabs at ${width}px`).toHaveCount(3);
  for (const [i, selected] of [false, false, true].entries()) await expect(tabs.nth(i)).toHaveAttribute("aria-selected", String(selected));
  expect(await tabs.evaluateAll((all) => all.map((t) => t.querySelector(".agent-ws-dot") !== null)), `only the second tab is marked at ${width}px`).toEqual([false, true, false]);
}

/**
 * agent-page-workspace-long-tabs at 375 (Review Focus 4): the page does not scroll sideways, the
 * tab list does, and End moves focus from the selected tab to the tenth. It runs before the
 * screenshot and puts back the selection, focus and scroll it changed.
 */
async function assertLongTabs(page: Page) {
  const list = page.getByRole("tablist", { name: "Workspace" });
  const tabs = list.getByRole("tab");
  await expect(tabs).toHaveCount(10);
  const page375 = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(page375.scroll, `the page does not scroll sideways: ${JSON.stringify(page375)}`).toBeLessThanOrEqual(page375.client);
  const own = await list.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, left: el.scrollLeft }));
  expect(own.scroll, `the tab list scrolls sideways: ${JSON.stringify(own)}`).toBeGreaterThan(own.client);
  const selected = await tabs.evaluateAll((all) => all.findIndex((t) => t.getAttribute("aria-selected") === "true"));
  const pageScroll = await page.evaluate(() => [window.scrollX, window.scrollY]);
  // The fixture opens on the tenth tab, so End from there proves nothing: Home first, then End.
  await list.getByRole("tab", { selected: true }).focus();
  await page.keyboard.press("Home");
  await expect(tabs.nth(0), "Home focuses the first tab").toBeFocused();
  await expect(tabs.nth(0), "Home selects the first tab").toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(tabs.nth(9), "End focuses the tenth tab").toBeFocused();
  await expect(tabs.nth(9), "End selects the tenth tab").toHaveAttribute("aria-selected", "true");
  // Put back what the screenshot that follows sees: the selected tab, no focus, the scroll positions.
  if (selected >= 0 && selected !== 9) await tabs.nth(selected).click();
  await expect(tabs.nth(Math.max(selected, 0))).toHaveAttribute("aria-selected", "true");
  await page.evaluate(
    ({ left, x, y }) => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      const el = document.querySelector<HTMLElement>('[role="tablist"][aria-label="Workspace"]');
      if (el) el.scrollLeft = left;
      window.scrollTo(x, y);
    },
    { left: own.left, x: pageScroll[0], y: pageScroll[1] },
  );
}

/** The pending ask (PR 6): its text is all shown, and it sits clear of the view header and the composer. */
async function assertAskPending(page: Page, width: number) {
  const pending = page.locator("[data-sandbox-ask]");
  await expect(pending, `the pending ask is shown at ${width}px`).toBeVisible();
  // The workspace panel scrolls inside itself: bring the ask into its view first.
  await pending.scrollIntoViewIfNeeded();
  const box = await pending.evaluate((el) => {
    const text = el.querySelector("[data-sandbox-ask-text]")!;
    const rect = (sel: string) => {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
    };
    const own = el.getBoundingClientRect();
    return {
      textScroll: [text.scrollWidth, text.clientWidth, text.scrollHeight, text.clientHeight],
      own: { left: own.left, right: own.right, top: own.top, bottom: own.bottom },
      header: rect(".agent-view-heading"),
      composer: rect('[data-agent="composer"]'),
    };
  });
  const [scrollW, clientW, scrollH, clientH] = box.textScroll;
  expect(scrollW, `the ask text is not clipped sideways at ${width}px`).toBeLessThanOrEqual(clientW);
  expect(scrollH, `the ask text is not clipped vertically at ${width}px`).toBeLessThanOrEqual(clientH);
  for (const [name, other] of [["view header", box.header], ["composer", box.composer]] as const) {
    if (other === null) continue;
    const x = Math.min(box.own.right, other.right) - Math.max(box.own.left, other.left);
    const y = Math.min(box.own.bottom, other.bottom) - Math.max(box.own.top, other.top);
    expect(x > 1 && y > 1, `the pending ask overlaps the ${name} at ${width}px: ${JSON.stringify(box)}`).toBe(false);
  }
}

/** The frame widths the chart text is checked at, besides the frame's own (polish wave, item A). */
const CHART_FRAME_WIDTHS = [320, 768, 1000, 1440] as const;

/**
 * agent-page-code-chart (polish wave, item A): the kit's chart text renders at its CSS size
 * (within 10%) and the stage labels never overlap, at the frame's own width and at each of
 * CHART_FRAME_WIDTHS (the kit's body has 16px padding on each side, so the chart element is
 * set to the frame width less 32px). Run after the screenshots: it changes the frame's layout.
 */
async function assertChartText(page: Page, width: number) {
  const view = await inlineSandboxView(page);
  expect(view, `agent-page-code-chart has a code view at ${width}px`).not.toBeNull();
  await view!.scrollIntoViewIfNeeded();
  const handle = await view!.locator("iframe[data-sandbox-frame]").first().elementHandle({ timeout: 8_000 });
  const frame = handle ? await handle.contentFrame() : null;
  expect(frame, `the chart view has a document at ${width}px`).not.toBeNull();
  await expect
    .poll(() => frame!.locator("svg.jb-chart text.jb-chart-label").count(), { message: `the chart drew its labels at ${width}px`, timeout: 8_000 })
    .toBeGreaterThan(0);
  for (const frameWidth of [null, ...CHART_FRAME_WIDTHS]) {
    const at = frameWidth === null ? `the frame's own width (page ${width}px)` : `frame width ${frameWidth}px (page ${width}px)`;
    const got = await frame!.evaluate(async (fw) => {
      const host = document.getElementById("stages")!;
      if (fw !== null) host.style.setProperty("width", `${fw - 32}px`);
      // The kit's ResizeObserver runs before the next paint and schedules the redraw on a timer
      // (polish fix 1: never inside the callback), so wait two frames and then a timer queued
      // after the kit's.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      const svg = host.querySelector<SVGSVGElement>("svg.jb-chart")!;
      const box = svg.getBoundingClientRect();
      const texts = [...svg.querySelectorAll<SVGTextElement>("text")].map((t) => {
        // Firefox's SVG element box extends past both ends of the text. Use the
        // characters' bounds to check the chart edges and gaps between neighbours.
        const range = document.createRange();
        range.selectNodeContents(t);
        const r = range.getBoundingClientRect();
        return {
          text: t.childNodes[0]?.textContent ?? "",
          row: t.getAttribute("y") ?? "",
          fontSize: Number.parseFloat(getComputedStyle(t).fontSize),
          height: t.getBoundingClientRect().height,
          left: r.left - box.left,
          right: r.right - box.left,
        };
      });
      return {
        scale: box.width / svg.viewBox.baseVal.width,
        width: box.width,
        texts,
        scroll: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
      };
    }, frameWidth);
    expect(Math.abs(got.scale - 1), `the chart's SVG is drawn at its own width, not scaled, at ${at}: ${JSON.stringify(got)}`).toBeLessThanOrEqual(0.1);
    expect(got.texts.map((t) => t.text).sort(), `every stage label is shown in full at ${at}`).toEqual(CODE_CHART_STAGES.map((s) => s.label).sort());
    const rows = new Map<string, typeof got.texts>();
    for (const t of got.texts) {
      // A label's box is about 1.2 times its font size; a scaled SVG would make it 2.5 times.
      const ratio = t.height / (t.fontSize * got.scale);
      expect(ratio, `"${t.text}" renders at its CSS size at ${at}: ${JSON.stringify(t)}`).toBeGreaterThanOrEqual(0.9);
      expect(t.height / t.fontSize, `"${t.text}" is not drawn larger than its CSS size at ${at}: ${JSON.stringify(t)}`).toBeLessThanOrEqual(1.6);
      expect(t.left, `"${t.text}" starts inside the chart at ${at}`).toBeGreaterThanOrEqual(-0.5);
      expect(t.right, `"${t.text}" ends inside the chart at ${at}`).toBeLessThanOrEqual(got.width + 0.5);
      rows.set(t.row, [...(rows.get(t.row) ?? []), t]);
    }
    for (const row of rows.values()) {
      row.sort((a, b) => a.left - b.left);
      for (let i = 1; i < row.length; i++) {
        expect(row[i].left - row[i - 1].right, `"${row[i - 1].text}" and "${row[i].text}" keep apart at ${at}`).toBeGreaterThanOrEqual(4);
      }
    }
    if (frameWidth === null) {
      expect(got.scroll[0], `the chart view does not scroll sideways at ${at}`).toBeLessThanOrEqual(got.scroll[1]);
    }
  }
}

for (const width of WIDTHS) {
  for (const theme of THEMES) {
    test.describe(`agent page w${width} ${theme}`, () => {
      test.use({ viewport: { width, height: HEIGHT }, colorScheme: theme });
      for (const state of STATES) {
        const route = VISUAL_ROUTES.find((entry) => entry.path === `/ui-gallery/states/${state}`);
        test(`${state} w${width} ${theme}`, async ({ page }) => {
          test.skip(AUTHENTICATED_ONLY, "Explicit authenticated-only screenshot subset.");
          expect(route, `${state} is in the visual inventory`).toBeDefined();
          // The appearance choice is the rolefit-theme cookie, which the head script applies before first paint.
          await page.context().addCookies([{ name: "rolefit-theme", value: theme, url: test.info().project.use.baseURL! }]);
          await page.goto(route!.path, { waitUntil: "networkidle" });
          await expect(page.locator("body")).toBeVisible();
          await assertRuntimeContracts(page);
          await assertAgentLayout(page, state, width);
          if (state === "agent-page-workspace-tabs") await assertWorkspaceTabs(page, width);
          if (state === "agent-page-workspace-legacy") await assertLegacyTabs(page, width);
          if (state === "agent-page-ask-pending") await assertAskPending(page, width);
          // Before the screenshot, so a stale baseline cannot stop it (Review Focus 4); it restores focus and scroll.
          if (state === "agent-page-workspace-long-tabs" && width === PHONE_WIDTH) await assertLongTabs(page);
          await expect(page).toHaveScreenshot(`${route!.id}-w${width}-${theme}.png`, { fullPage: true });
          if (width === PHONE_WIDTH) {
            const view = await inlineSandboxView(page);
            if (state === "agent-page-ask-pending") expect(view, `${state} has a code view at ${width}px`).not.toBeNull();
            if (view) await screenshotSandboxView(view, `${route!.id}-w${width}-${theme}-view.png`);
          }
          // After the screenshots: this changes the frame's layout.
          if (state === "agent-page-code-chart") await assertChartText(page, width);
        });
      }
    });
  }
}
