import { expect, test, type Locator, type Page } from "@playwright/test";
import { contrast } from "../../lib/theme/contrast";
import { palette } from "../../themes/sunny/palette";
import { offPaletteColours, unreadableText } from "./paletteSweep";

// The four workspace pages and the companies page (Astryx plan Task 8): the production components
// with fixed data and stubbed actions at /ui-gallery/workspaces. A browser spec because jsdom has
// missed real-browser bugs here (typing, focus after a row moves, double presses, overflow, targets).

const PAGES = ["shortlist", "applications", "documents", "looking-for", "companies"] as const;
const URL = (p: string, extra = "") => `/ui-gallery/workspaces?page=${p}${extra}`;
type Call = { name: string; args: unknown[] };
const posted = async (page: Page): Promise<Call[]> => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
const named = async (page: Page, name: string) => (await posted(page)).filter((c) => c.name === name);
// An inline failure is the shared Alert in its error tone: the banner's error status, its icon and its words, announced.
const failures = async (page: Page, text: string) => {
  const banner = page.locator('.astryx-banner[data-status="error"]').filter({ hasText: text }).first();
  await expect(banner, `an error-tone alert saying "${text}"`).toBeVisible();
  await expect(banner.locator("svg").first()).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: text }).first()).toBeAttached();
};
const focusIsReal = async (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null)).toBe(true);
const waitArmed = (page: Page) => page.waitForTimeout(450); // ArmedButton ignores a press within 400ms of another

async function open(page: Page, p: string, extra = "") {
  await page.goto(URL(p, extra), { waitUntil: "networkidle" });
}

for (const mode of ["light", "dark"] as const) {
  test.describe(`${mode}`, () => {
    test.use({ colorScheme: mode });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: mode, url: baseURL! }]);
    });

    for (const p of PAGES) {
      for (const width of [1440, 390]) {
        test(`${p} renders with sample data, one main, no horizontal overflow at ${width}`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await open(page, p);
          expect(await page.locator("main, [role=main]").count()).toBe(1);
          expect(await page.getByRole("heading", { level: 1 }).count()).toBe(1);
          const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
          expect(sw).toBeLessThanOrEqual(cw);
        });
      }

      test(`${p}: every interactive element is at least 44x44 and at most one main-fill button`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 900 });
        await open(page, p);
        // Open what can open, so its controls are measured too.
        // (View résumé: a generated document's text, with its Download PDF and Copy.)
        for (const name of [/^Skipped/, "Agent activity (2)", "Show résumé text", "View résumé"]) {
          const t = page.getByRole("button", { name }).first();
          if (await t.count()) await t.click();
        }
        const small = await page.evaluate(() => {
          const out: string[] = [];
          // A field is measured by its control root (the box the theme sizes), never by the inner input or
          // trigger; everything else, and every button inside a field, by its own box.
          const FIELD = ".astryx-text-input, .astryx-number-input, .astryx-date-input, .astryx-selector, .astryx-text-area, .astryx-typeahead";
          const sel = `button, a[href], input:not([type=hidden]):not([type=file]), textarea, [role=combobox], [role=checkbox], [role=radio], [role=switch], label.resume-upload__pill, ${FIELD}`;
          const seen = new Set<Element>();
          for (const el of document.querySelectorAll<HTMLElement>(sel)) {
            if (el.closest("[hidden],[aria-hidden=true]") || getComputedStyle(el).visibility === "hidden") continue;
            // A link inside running text is exempt.
            if (el.tagName === "A" && el.closest("p, td, th, .astryx-text, .astryx-markdown")) continue;
            const root = el.closest(FIELD);
            const target = root && el !== root && el.matches("input, textarea, [role=combobox]") ? root : el;
            if (seen.has(target)) continue;
            seen.add(target);
            const r = target.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            // The skip link is a 1px box until it is focused (measured on its own below).
            if (target.getAttribute("data-testid") === "skip-to-content") continue;
            if (r.width < 43.5 || r.height < 43.5) out.push(`${target.tagName}${target.className && typeof target.className === "string" ? "." + target.className.split(" ")[0] : ""} ${target.getAttribute("aria-label") ?? target.textContent?.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
          return out;
        });
        expect(small).toEqual([]);
        // The skip link, once focused.
        await page.goto(URL(p));
        await page.keyboard.press("Tab");
        const skip = await page.getByTestId("skip-to-content").boundingBox();
        expect(skip!.height, "skip link height").toBeGreaterThanOrEqual(43.5);
        expect(await page.locator('[data-variant="primary"]').count()).toBeLessThanOrEqual(1);
      });
    }

    test("every chip on the companies page reaches 4.5:1 against its fill", async ({ page }) => {
      await open(page, "companies");
      const chips = await page.evaluate(() => {
        const out: Array<{ text: string; fg: string; bg: string }> = [];
        for (const el of document.querySelectorAll<HTMLElement>(".astryx-badge, [class*=badge]")) {
          if (!el.textContent?.trim()) continue;
          const s = getComputedStyle(el);
          out.push({ text: el.textContent.trim(), fg: s.color, bg: s.backgroundColor });
        }
        return out;
      });
      expect(chips.length).toBeGreaterThan(10);
      const toHex = (c: string) => { const m = c.match(/[\d.]+/g)!.map(Number); return `#${m.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`; };
      for (const c of chips) expect.soft(contrast(toHex(c.fg), toHex(c.bg)), `${c.text}: ${c.fg} on ${c.bg}`).toBeGreaterThanOrEqual(4.5);
    });
  });
}

test.describe("shortlist actions", () => {
  test("Shortlist sends the job and state once, a double press does not repeat it, and focus lands on the moved row", async ({ page }) => {
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 2" });
    await row.getByRole("button", { name: "Shortlist" }).dblclick();
    await expect.poll(async () => (await named(page, "setShortlistState")).length).toBe(1);
    await page.waitForTimeout(300);
    expect(await named(page, "setShortlistState")).toEqual([{ name: "setShortlistState", args: ["gh:acme:2", "shortlisted"] }]);
    await focusIsReal(page);
  });

  test("by keyboard: Skip, a typed note and a reason send the skip with the note, and focus stays on the page", async ({ page }) => {
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 2" });
    await row.getByRole("button", { name: "Skip" }).focus();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("textbox", { name: /Note/ })).toBeFocused();
    await page.keyboard.type("Too far");
    await waitArmed(page);
    await row.getByRole("button", { name: "Location" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await named(page, "setShortlistState")).length).toBe(1);
    expect((await posted(page))[0].args).toEqual(["gh:acme:2", "skipped", "location", "Too far"]);
    await focusIsReal(page);
  });

  test("Undo on an agent's change calls undo once with its id and the row goes back to Suggested", async ({ page }) => {
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 6" });
    await row.getByRole("button", { name: "Undo" }).dblclick();
    await expect.poll(async () => (await named(page, "undoAgent")).length).toBe(1);
    expect((await named(page, "undoAgent"))[0].args).toEqual([6]);
    await expect(page.getByRole("region", { name: /Suggested/ }).or(page.locator("section").filter({ hasText: "Suggested" }).first()).getByRole("article", { name: "Engineer 6" })).toBeVisible();
    await focusIsReal(page);
  });

  test("a failed action shows an announced error and the row stays where it was", async ({ page }) => {
    await open(page, "shortlist", "&fail=1");
    const row = page.getByRole("article", { name: "Engineer 2" });
    await row.getByRole("button", { name: "Later" }).click();
    await failures(page, "That change could not be saved. Try again.");
    await expect(page.locator("section").filter({ hasText: "Suggested" }).first().getByRole("article", { name: "Engineer 2" })).toBeVisible();
  });

  test("Compare enables with two rows checked and links to the agent with both ids", async ({ page }) => {
    await open(page, "shortlist");
    await page.getByRole("checkbox", { name: "Compare Engineer 2" }).check({ force: true });
    await page.getByRole("checkbox", { name: "Compare Engineer 3" }).check({ force: true });
    await expect(page.getByRole("link", { name: "Compare" })).toHaveAttribute("href", "/?compare=gh%3Aacme%3A2,gh%3Aacme%3A3");
  });

  test("the empty state keeps its words and its call to action", async ({ page }) => {
    await open(page, "shortlist", "&empty=1");
    await expect(page.getByText("Nothing on your shortlist yet")).toBeVisible();
    await expect(page.getByRole("link", { name: "Ask the agent" })).toHaveAttribute("href", "/");
    await page.getByRole("button", { name: "Refresh suggestions" }).click();
    await expect.poll(async () => (await named(page, "refreshSuggested")).length).toBe(1);
  });
});

test.describe("applications", () => {
  test("a status change posts the chosen stage once, and a typed note posts what is shown", async ({ page }) => {
    await open(page, "applications");
    const row = page.getByRole("article", { name: "Engineer 42" });
    await row.getByRole("combobox", { name: "Stage" }).click();
    await page.getByRole("option", { name: "Offer", exact: true }).click();
    await row.getByRole("button", { name: "Move" }).dblclick();
    await expect.poll(async () => (await named(page, "setStage")).length).toBe(1);
    await page.waitForTimeout(300);
    expect((await named(page, "setStage"))[0].args).toEqual(["gh:acme:42", "offer"]);
    await focusIsReal(page);
    const moved = page.getByRole("article", { name: "Engineer 42" });
    await moved.getByRole("textbox", { name: "Add a note" }).click();
    await page.keyboard.type("Sent thank-you email");
    await expect(moved.getByRole("textbox", { name: "Add a note" })).toHaveValue("Sent thank-you email");
    await waitArmed(page);
    await moved.getByRole("button", { name: "Add note" }).click();
    await expect.poll(async () => (await named(page, "addNote")).length).toBe(1);
    expect((await named(page, "addNote"))[0].args).toEqual(["gh:acme:42", "Sent thank-you email"]);
  });

  test("closing needs a reason, and a failed move shows an announced error", async ({ page }) => {
    await open(page, "applications", "&fail=1");
    const row = page.getByRole("article", { name: "Engineer 42" });
    await row.getByRole("combobox", { name: "Stage" }).click();
    await page.getByRole("option", { name: "Closed", exact: true }).click();
    await expect(row.getByRole("button", { name: "Move" })).toHaveAttribute("aria-disabled", "true");
    await row.getByRole("combobox", { name: "Why it closed" }).click();
    await page.getByRole("option", { name: "Withdrawn", exact: true }).click();
    await row.getByRole("button", { name: "Move" }).click();
    await failures(page, "That move could not be saved. Try again.");
    expect((await named(page, "setStage"))[0].args).toEqual(["gh:acme:42", "closed", "withdrawn"]);
  });

  test("the agent's stage move has an Undo that is called once; the empty state links to the shortlist", async ({ page }) => {
    await open(page, "applications");
    await page.getByRole("article", { name: "Engineer 43" }).getByRole("button", { name: "Undo" }).dblclick();
    await expect.poll(async () => (await named(page, "undoAgent")).length).toBe(1);
    await open(page, "applications", "&empty=1");
    await expect(page.getByRole("link", { name: "Open your shortlist" })).toHaveAttribute("href", "/shortlist");
  });
});

test.describe("documents", () => {
  test("Delete asks first, focus follows, and confirming sends the id once", async ({ page }) => {
    await open(page, "documents");
    const row = page.getByRole("article", { name: "cv-2026.pdf" });
    await row.getByRole("button", { name: "Delete" }).focus();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("button", { name: "Delete" })).toBeFocused();
    await waitArmed(page);
    await row.getByRole("button", { name: "Delete" }).click();
    await waitArmed(page);
    await row.getByRole("button", { name: "Delete permanently" }).dblclick();
    await expect.poll(async () => (await named(page, "deleteDocument")).length).toBe(1);
    await page.waitForTimeout(300);
    expect(await named(page, "deleteDocument")).toEqual([{ name: "deleteDocument", args: ["44444444-4444-4444-8444-444444444444"] }]);
    await focusIsReal(page);
  });

  test("a failed replacement shows an announced error", async ({ page }) => {
    await open(page, "documents", "&fail=1");
    const row = page.getByRole("article", { name: "cv-2026.pdf" });
    await row.getByRole("button", { name: "Use as résumé" }).click();
    await waitArmed(page);
    await row.getByRole("button", { name: "Replace résumé" }).click();
    await failures(page, "That change could not be saved. Try again.");
  });

  // The upload is the page's own fetch. The gallery lets no write leave the page (Task M fix round 1, B3), so the
  // harness answers it and records the form it was sent: the route, the field and the file. Before the harness had
  // that answer, the gallery's seal refused the upload and the page said it had not gone through.
  test("an upload posts the chosen file to the upload route", async ({ page }) => {
    const left: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && request.method() !== "HEAD") left.push(`${request.method()} ${request.url()}`);
    });
    await open(page, "documents");
    await page.locator('input[type="file"]').setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("hello") });
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect.poll(() => named(page, "upload")).toEqual([{ name: "upload", args: ["/api/agent/upload", [["file", "notes.md", "text/markdown", 5]]] }]);
    await expect(page.getByRole("status").filter({ hasText: "Uploaded notes.md." }).first()).toBeVisible();
    await expect(page.locator('.astryx-banner[data-status="error"]')).toHaveCount(0);
    expect(JSON.parse((await page.getByTestId("gallery-blocked").textContent()) ?? "[]"), "nothing reached the gallery's seal").toEqual([]);
    expect(left, "nothing left the page").toEqual([]);
  });

  test("the generated documents show their badges and the empty page keeps its words", async ({ page }) => {
    await open(page, "documents");
    const list = page.getByRole("list", { name: "Generated documents" });
    // The badges' own words, whole: the row's "View cover letter" button holds the same words.
    await expect(list.getByText("Cover letter", { exact: true })).toBeVisible();
    await expect(list.getByText("Outdated", { exact: true })).toBeVisible();
    await open(page, "documents", "&empty=1");
    await expect(page.getByText("No résumé yet. Upload one below, or add it on your profile.")).toBeVisible();
    await expect(page.getByText("No uploads yet.")).toBeVisible();
  });
});

test.describe("looking for", () => {
  const field = (page: Page, label: RegExp | string) => page.getByRole("textbox", { name: label }).first();
  async function typeInto(page: Page, label: RegExp | string, value: string) {
    await field(page, label).click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(value);
  }

  test("every character typed with real keys is kept: the first key after load, after a save and after a cancel", async ({ page }) => {
    await open(page, "looking-for");
    await typeInto(page, /^Must-haves/, "Go or Rust");
    await expect(field(page, /^Must-haves/)).toHaveValue("Go or Rust");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await named(page, "saveMemo")).length).toBe(1);
    expect(((await named(page, "saveMemo"))[0].args[0] as Record<string, string>).mustHaves).toBe("Go or Rust");
    await expect(page.getByRole("status").filter({ hasText: "Saved as version 4." }).first()).toBeVisible();
    // After a save: the first key.
    await typeInto(page, /^Anything else/, "Four-day week");
    await expect(field(page, /^Anything else/)).toHaveValue("Four-day week");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await named(page, "saveMemo")).length).toBe(2);
    expect(((await named(page, "saveMemo"))[1].args[0] as Record<string, string>).other).toBe("Four-day week");
  });

  test("the first key after a cancelled edit is kept, and Save then posts what is shown", async ({ page }) => {
    await open(page, "looking-for");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: "Cancel edit" }).click();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeFocused();
    await typeInto(page, /^Deal-breakers/, "No travel");
    await expect(field(page, /^Deal-breakers/)).toHaveValue("No travel");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await named(page, "saveMemo")).length).toBe(1);
    expect(((await named(page, "saveMemo"))[0].args[0] as Record<string, string>).dealBreakers).toBe("No travel");
  });

  test("Approve sends the proposal once with a double press, and Edit then Approve with edits posts the edited text", async ({ page }) => {
    await open(page, "looking-for");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await typeInto(page, /^Compensation/, "At least $170k base");
    await page.getByRole("button", { name: "Approve with edits" }).click();
    await expect.poll(async () => (await named(page, "resolveProposal")).length).toBe(1);
    const [id, decision, doc] = (await named(page, "resolveProposal"))[0].args as [string, string, Record<string, string>];
    expect([id, decision, doc.compensation]).toEqual(["00000000-0000-4000-8000-0000000000a1", "approve", "At least $170k base"]);
    await focusIsReal(page);
  });

  test("a double press on Approve sends one decision; Decline sends decline", async ({ page }) => {
    await open(page, "looking-for");
    await page.getByRole("button", { name: "Approve", exact: true }).dblclick();
    await expect.poll(async () => (await named(page, "resolveProposal")).length).toBe(1);
    await page.waitForTimeout(300);
    expect(await named(page, "resolveProposal")).toHaveLength(1);
    await open(page, "looking-for");
    await page.getByRole("button", { name: "Decline" }).click();
    await expect.poll(async () => (await named(page, "resolveProposal")).length).toBe(1);
    expect((await named(page, "resolveProposal"))[0].args).toEqual(["00000000-0000-4000-8000-0000000000a1", "decline"]);
  });

  test("a failed save shows an announced error and keeps what was typed", async ({ page }) => {
    await open(page, "looking-for", "&fail=1");
    await typeInto(page, /^Must-haves/, "Go");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await failures(page, "That change could not be saved. Try again.");
    await expect(field(page, /^Must-haves/)).toHaveValue("Go");
  });

  test("Save keeps its size while saving (the saved message may move the page, as it always did)", async ({ page }) => {
    await open(page, "looking-for", "&empty=1");
    await typeInto(page, /^Must-haves/, "Go");
    const save = page.getByRole("button", { name: "Save", exact: true });
    const before = await save.boundingBox();
    await save.click();
    const during = await save.boundingBox();
    expect({ w: during?.width, h: during?.height }).toEqual({ w: before?.width, h: before?.height });
  });

  test("restoring a version posts its number", async ({ page }) => {
    await open(page, "looking-for");
    await page.getByRole("list", { name: "Versions" }).getByRole("button", { name: "Restore" }).first().click();
    await expect.poll(async () => (await named(page, "restoreMemo")).length).toBe(1);
    expect((await named(page, "restoreMemo"))[0].args).toEqual([2]);
  });
});

test.describe("companies", () => {
  test("Include and Exclude send the company and verdict once, with the choice shown and focus kept", async ({ page }) => {
    await open(page, "companies");
    const card = page.locator("[data-company-card]").filter({ hasText: "Company 5" });
    await card.getByRole("button", { name: "Include" }).dblclick();
    await expect.poll(async () => (await named(page, "setCompanyOverride")).length).toBe(1);
    await page.waitForTimeout(300);
    expect((await named(page, "setCompanyOverride"))[0].args).toEqual([5, "include"]);
    await expect(card.getByRole("button", { name: "Include" })).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByText("Included · you")).toBeVisible();
    await focusIsReal(page);
  });

  test("a failed override shows an announced error and the choice does not change", async ({ page }) => {
    await open(page, "companies", "&fail=1");
    const card = page.locator("[data-company-card]").filter({ hasText: "Company 5" });
    await card.getByRole("button", { name: "Exclude" }).click();
    await failures(page, "That change could not be saved. Try again.");
    await expect(card.getByRole("button", { name: "Exclude" })).toHaveAttribute("aria-pressed", "false");
  });

  test("long names, many chips and an unbroken token wrap inside their card at 390", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await open(page, "companies");
    const overflow = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-company-card]")].filter((c) => c.scrollWidth > c.clientWidth + 1).length);
    expect(overflow).toBe(0);
  });

  test("the empty corpus keeps its words and links", async ({ page }) => {
    await open(page, "companies", "&empty=1");
    await expect(page.getByRole("heading", { name: "No companies yet" })).toBeVisible();
    await expect(page.getByRole("link", { name: "company preferences" })).toHaveAttribute("href", "/profile");
  });
});


// ---- Fix round 1 -----------------------------------------------------------------------------------

const visibleFocus = async (page: Page, what: string) => {
  await expect
    .poll(() => page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return "body";
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && style.visibility !== "hidden" ? "ok" : "hidden";
    }), { message: `focus after ${what}` })
    .toBe("ok");
};

test.describe("the agent page's activity panel", () => {
  test("is capped at 30dvh, scrolls inside itself, leaves the conversation list visible, and every Undo is reachable by keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 840 });
    await open(page, "agent");
    await page.getByRole("button", { name: "Agent activity (25)" }).click();
    const list = page.locator(".workspace-activity__list");
    await expect(list).toBeVisible();
    const box = (await list.boundingBox())!;
    expect(box.height, "list height").toBeLessThanOrEqual(840 * 0.3 + 1);
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight), "the list scrolls inside itself").toBe(true);
    expect(await list.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
    // The conversation list stays on screen, above the panel, and the sidebar does not grow past the viewport.
    const threads = page.getByRole("link", { name: "Prep my Acme application" });
    await expect(threads).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
    // One top rule, not two.
    const rules = await page.locator(".workspace-activity").evaluate((el) => `${getComputedStyle(el).borderTopWidth}|${getComputedStyle(el).paddingTop}`);
    expect(rules).toBe("0px|0px");
    // By keyboard: Tab through the entries' Undo buttons; each one scrolls into view inside the list.
    await page.getByRole("button", { name: "Agent activity (25)" }).focus();
    const names = new Set<string>();
    for (let i = 0; i < 80 && names.size < 25; i += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const li = el.closest("li");
        if (!li || el.textContent?.trim() !== "Undo") return null;
        const r = el.getBoundingClientRect();
        const box = li.parentElement!.getBoundingClientRect();
        return { key: li.textContent ?? "", inside: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 };
      });
      if (info) {
        expect(info.inside, "the focused Undo is visible inside the list").toBe(true);
        names.add(info.key + names.size);
      }
    }
    expect(names.size).toBe(25);
  });
});

test.describe("the skip link and the documents controls", () => {
  for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
    test(`Add a file (${scheme}): Tab reaches it, only the pill draws a ring, in the palette's focus colour, and Enter and Space open the chooser`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ colorScheme: scheme });
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
      const page = await context.newPage();
      await open(page, "documents");
      const input = page.getByLabel("Add a file");
      // Real Tab presses from the page start, until it lands there.
      let tabs = 0;
      while (tabs < 120 && !(await input.evaluate((el) => el === document.activeElement))) {
        await page.keyboard.press("Tab");
        tabs += 1;
      }
      await expect(input).toBeFocused();
      const pill = page.locator("label.resume-upload__pill", { hasText: "Add a file" });
      const ring = await pill.evaluate((el) => { const s = getComputedStyle(el); return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor }; });
      expect(ring.style).toBe("solid");
      expect(ring.width).toBe("2px");
      const n = Number.parseInt(palette.focus[m].slice(1), 16);
      expect(ring.color).toBe(`rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`);
      expect(await input.evaluate((el) => getComputedStyle(el).outlineStyle), "the hidden input draws no ring").toBe("none");
      for (const key of ["Enter", "Space"]) {
        const chooser = page.waitForEvent("filechooser");
        await page.keyboard.press(key);
        await chooser;
      }
      await context.close();
    });
  }

  test("the job-title links under Generated for jobs are 44px tall and underline on hover only", async ({ page }) => {
    await open(page, "documents");
    const link = page.getByRole("list", { name: "Generated documents" }).getByRole("link").first();
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("none");
    await link.hover();
    await expect.poll(() => link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain("underline");
  });
});

test.describe("focus never falls to the body", () => {
  // Every control that goes away or is replaced when pressed: pressed by keyboard, focus is on a visible element after.
  const CASES: Array<[page: string, extra: string, name: string, act: (p: Page) => Promise<void>]> = [
    ["shortlist", "", "Start preparing", async (p) => p.getByRole("article", { name: "Engineer 4" }).getByRole("button", { name: "Start preparing" }).press("Enter")],
    ["shortlist", "", "Shortlist", async (p) => p.getByRole("article", { name: "Engineer 2" }).getByRole("button", { name: "Shortlist" }).press("Enter")],
    ["shortlist", "", "Later", async (p) => p.getByRole("article", { name: "Engineer 2" }).getByRole("button", { name: "Later" }).press("Enter")],
    ["shortlist", "", "Skip then Cancel", async (p) => { const r = p.getByRole("article", { name: "Engineer 2" }); await r.getByRole("button", { name: "Skip" }).press("Enter"); await r.getByRole("button", { name: "Cancel" }).press("Enter"); }],
    ["shortlist", "", "Skip then a reason", async (p) => { const r = p.getByRole("article", { name: "Engineer 2" }); await r.getByRole("button", { name: "Skip" }).press("Enter"); await p.waitForTimeout(450); await r.getByRole("button", { name: "Pay" }).press("Enter"); }],
    ["shortlist", "", "Undo on the agent's change", async (p) => p.getByRole("article", { name: "Engineer 6" }).getByRole("button", { name: "Undo" }).press("Enter")],
    ["shortlist", "&empty=1", "Refresh suggestions", async (p) => p.getByRole("button", { name: "Refresh suggestions" }).press("Enter")],
    ["applications", "", "Move", async (p) => { const r = p.getByRole("article", { name: "Engineer 42" }); await r.getByRole("combobox", { name: "Stage" }).click(); await p.getByRole("option", { name: "Offer", exact: true }).click(); await r.getByRole("button", { name: "Move" }).press("Enter"); }],
    ["applications", "", "Undo on the agent's move", async (p) => p.getByRole("article", { name: "Engineer 43" }).getByRole("button", { name: "Undo" }).press("Enter")],
    ["documents", "", "Delete then Cancel", async (p) => { const r = p.getByRole("article", { name: "cv-2026.pdf" }); await r.getByRole("button", { name: "Delete" }).press("Enter"); await r.getByRole("button", { name: "Cancel" }).press("Enter"); }],
    ["documents", "", "Delete permanently", async (p) => { const r = p.getByRole("article", { name: "cv-2026.pdf" }); await r.getByRole("button", { name: "Delete" }).press("Enter"); await p.waitForTimeout(450); await r.getByRole("button", { name: "Delete permanently" }).press("Enter"); }],
    ["documents", "", "Restore a version", async (p) => { const r = p.getByRole("list", { name: "Earlier résumés" }).getByRole("listitem").first(); await r.getByRole("button", { name: "Restore", exact: true }).press("Enter"); await p.waitForTimeout(450); await r.getByRole("button", { name: "Restore this version" }).press("Enter"); }],
    ["looking-for", "", "Approve", async (p) => p.getByRole("button", { name: "Approve", exact: true }).press("Enter")],
    ["looking-for", "", "Decline", async (p) => p.getByRole("button", { name: "Decline" }).press("Enter")],
    ["looking-for", "", "Edit then Approve with edits", async (p) => { await p.getByRole("button", { name: "Edit", exact: true }).press("Enter"); await p.getByRole("button", { name: "Approve with edits" }).press("Enter"); }],
    ["looking-for", "", "Edit then Cancel edit", async (p) => { await p.getByRole("button", { name: "Edit", exact: true }).press("Enter"); await p.getByRole("button", { name: "Cancel edit" }).press("Enter"); }],
    ["companies", "", "Include", async (p) => p.locator("[data-company-card]").filter({ hasText: "Company 5" }).getByRole("button", { name: "Include" }).press("Enter")],
    ["companies", "", "Refresh", async (p) => p.getByRole("button", { name: "Refresh", exact: true }).press("Enter")],
  ];
  for (const [pageName, extra, name, act] of CASES) {
    test(`${pageName}: after ${name}`, async ({ page }) => {
      await open(page, pageName, extra);
      await act(page);
      await page.waitForTimeout(500);
      await visibleFocus(page, name);
    });
  }
});

test.describe("a double tap does the action once @size", () => {
  // Two touch taps at the same point, 60ms apart: the second lands on whatever the first left there (the next row's
  // button, once the row has moved away), so it must be ignored.
  async function doubleTap(page: Page, target: Locator) {
    await target.scrollIntoViewIfNeeded();
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(60);
    await page.touchscreen.tap(x, y);
  }
  const card = (p: Page) => p.locator("[data-company-card]").filter({ hasText: "Company 5" });
  const row = (p: Page, name: string) => p.getByRole("article", { name });
  const TAPS: Array<[page: string, name: string, target: (p: Page) => Locator, call: string]> = [
    ["companies", "Include", (p) => card(p).getByRole("button", { name: "Include" }), "setCompanyOverride"],
    ["companies", "Exclude", (p) => card(p).getByRole("button", { name: "Exclude" }), "setCompanyOverride"],
    ["shortlist", "Shortlist", (p) => row(p, "Engineer 2").getByRole("button", { name: "Shortlist" }), "setShortlistState"],
    ["shortlist", "Later", (p) => row(p, "Engineer 2").getByRole("button", { name: "Later" }), "setShortlistState"],
    ["shortlist", "Start preparing", (p) => row(p, "Engineer 4").getByRole("button", { name: "Start preparing" }), "setStage"],
    ["shortlist", "Add to shortlist", (p) => p.getByRole("button", { name: "Add to shortlist" }).first(), "setShortlistState"],
  ];
  for (const [pageName, name, target, call] of TAPS) {
    test(`${pageName}: ${name}`, async ({ page }) => {
      test.skip(test.info().project.name !== "touch", "a touch project test");
      await open(page, pageName);
      await doubleTap(page, target(page));
      await page.waitForTimeout(700);
      expect((await named(page, call)).length).toBe(1);
    });
  }

  test("shortlist: Skip, then a double tap on a reason", async ({ page }) => {
    test.skip(test.info().project.name !== "touch", "a touch project test");
    await open(page, "shortlist");
    await row(page, "Engineer 2").getByRole("button", { name: "Skip" }).tap();
    await page.waitForTimeout(450);
    await doubleTap(page, row(page, "Engineer 2").getByRole("button", { name: "Pay" }));
    await page.waitForTimeout(700);
    expect((await named(page, "setShortlistState")).length).toBe(1);
  });
});

test.describe("Browse all's minimum fit and what the GET form submits", () => {
  async function submit(page: Page, prepare: (p: Page) => Promise<void>): Promise<string> {
    await open(page, "shortlist");
    let url = "";
    await page.route("**/shortlist?**", async (route) => { url = route.request().url(); await route.fulfill({ status: 200, contentType: "text/html", body: "ok" }); });
    await prepare(page);
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect.poll(() => url).not.toBe("");
    return new globalThis.URL(url).search;
  }
  const choose = async (page: Page, label: string, option: string) => {
    await page.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  const minFit = (page: Page) => page.getByRole("textbox", { name: /Minimum fit/ }).or(page.getByRole("spinbutton", { name: /Minimum fit/ })).first();

  test("left alone, the form submits the three fields empty, as the old form did", async ({ page }) => {
    expect(await submit(page, async () => {})).toBe("?verdict=&minFit=&remote=");
  });

  test("a verdict, a minimum fit and the remote option are submitted as chosen", async ({ page }) => {
    const search = await submit(page, async (p) => {
      await choose(p, "Verdict", "Approved");
      await minFit(p).click();
      await p.keyboard.type("70");
      await choose(p, "Arrangement", "Remote only");
    });
    expect(search).toBe("?verdict=approve&minFit=70&remote=1");
  });

  test("a non-number and a fraction are never submitted", async ({ page }) => {
    await open(page, "shortlist");
    let submitted = false;
    await page.route("**/shortlist?**", async (route) => { submitted = true; await route.fulfill({ status: 200, contentType: "text/html", body: "ok" }); });
    await minFit(page).click();
    await page.keyboard.type("7a5");
    await page.keyboard.press("Tab");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await page.waitForTimeout(500);
    expect(submitted, "7a5 is not submitted").toBe(false);
    await expect(page.getByRole("alert").filter({ hasText: /number/i }).first()).toBeVisible();
    await minFit(page).fill("7.5");
    await page.keyboard.press("Tab");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await page.waitForTimeout(500);
    expect(submitted, "7.5 is not submitted").toBe(false);
  });

  test("a number over the range is held to it when the field is left", async ({ page }) => {
    await open(page, "shortlist");
    const field = minFit(page);
    await field.click();
    await page.keyboard.type("150");
    await page.keyboard.press("Tab");
    await expect(field).toHaveValue("100");
  });

  // Without leaving the field. Out of range, the arrows bring the value to the nearest bound and never wrap;
  // empty, they do what a native number input with min 0, max 100, step 1 does (up gives 1, down gives 0).
  const KEYS: Array<[typed: string, key: string, shown: string]> = [
    ["150", "ArrowUp", "100"], ["150", "ArrowDown", "100"], ["1000", "ArrowUp", "100"], ["101", "ArrowUp", "100"],
    ["-5", "ArrowDown", "0"], ["-5", "ArrowUp", "0"], ["", "ArrowUp", "1"], ["", "ArrowDown", "0"],
    ["100", "ArrowUp", "100"], ["0", "ArrowDown", "0"], ["7", "ArrowUp", "8"], ["7", "ArrowDown", "6"],
  ];
  for (const [typed, key, shown] of KEYS) {
    test(`typed ${JSON.stringify(typed)} then ${key}, still in the field, shows ${shown}`, async ({ page }) => {
      await open(page, "shortlist");
      const field = minFit(page);
      await field.click();
      if (typed) await page.keyboard.type(typed);
      await page.keyboard.press(key);
      await expect(field).toHaveValue(shown);
      // And what the form would send is that number.
      expect(await page.locator('input[name="minFit"]').inputValue()).toBe(shown);
      await page.keyboard.press(key);
      expect(Number(await field.inputValue())).toBeGreaterThanOrEqual(0);
      expect(Number(await field.inputValue())).toBeLessThanOrEqual(100);
    });
  }
});

test.describe("announcements, failures and one main fill", () => {
  test("a shortlist triage action announces its result from a live region outside the button", async ({ page }) => {
    await open(page, "shortlist");
    await page.getByRole("article", { name: "Engineer 2" }).getByRole("button", { name: "Later" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved Engineer 2 for later." }).first()).toBeAttached();
    expect(await page.getByRole("status").filter({ hasText: "Saved Engineer 2 for later." }).first().evaluate((el) => Boolean(el.closest("button")))).toBe(false);
  });

  test("a failed stage move puts the Stage control back on the application's real stage, with the error announced", async ({ page }) => {
    await open(page, "applications", "&fail=1");
    const row = page.getByRole("article", { name: "Engineer 42" });
    await expect(row.getByRole("combobox", { name: "Stage" })).toContainText("Applied");
    await row.getByRole("combobox", { name: "Stage" }).click();
    await page.getByRole("option", { name: "Offer", exact: true }).click();
    await expect(row.getByRole("combobox", { name: "Stage" })).toContainText("Offer");
    await row.getByRole("button", { name: "Move" }).click();
    await failures(page, "That move could not be saved. Try again.");
    await expect(row.getByRole("combobox", { name: "Stage" })).toContainText("Applied");
  });

  test("a failed admin Refresh shows an announced error in place, the page stays, and focus stays on the button", async ({ page }) => {
    await open(page, "companies", "&fail=1");
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await refresh.press("Enter");
    await failures(page, "Refresh failed. Try again.");
    await expect(refresh).toBeFocused();
    await expect(page.getByRole("heading", { level: 1, name: "Companies" })).toBeVisible();
  });

  test("the credit notice is a warning with its icon and wording", async ({ page }) => {
    await open(page, "companies");
    const banner = page.locator("[data-company-credit] .astryx-banner");
    await expect(banner).toHaveAttribute("data-status", "warning");
    await expect(banner).toContainText("Company classification paused — OpenRouter out of credits. 1,200 companies awaiting classification.");
    await expect(banner.locator("svg").first()).toBeVisible();
  });

  test("looking for: one main fill with a proposal waiting (Approve) and with none (Save)", async ({ page }) => {
    await open(page, "looking-for");
    const primary = page.locator('[data-variant="primary"]');
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveAccessibleName("Approve");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveAccessibleName("Approve with edits");
    await page.getByRole("button", { name: "Cancel edit" }).click();
    await page.getByRole("button", { name: "Decline" }).click();
    await expect(page.getByRole("button", { name: "Decline" })).toHaveCount(0);
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveAccessibleName("Save");
  });

  test("the compare checkbox is level with the title; a 93 fit and the Cover letter chip stay on one line at 390", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 2" });
    const box = await row.locator("input[type=checkbox]").boundingBox();
    const title = await row.getByRole("link", { name: "Engineer 2" }).boundingBox();
    expect(Math.abs((box!.y + box!.height / 2) - (title!.y + title!.height / 2))).toBeLessThanOrEqual(2);
    for (const [where, text, atLeast] of [["shortlist", "fit", 7], ["documents", "Cover letter", 1], ["applications", "Cover letter", 1]] as const) {
      await open(page, where);
      const chips = await page.locator(".workspace-chip", { hasText: text }).all();
      expect(chips.length, `${where}: ${text} chips found`).toBeGreaterThanOrEqual(atLeast);
      for (const chip of chips) {
        const oneLine = await chip.evaluate((el) => Math.round(el.getBoundingClientRect().height) <= 24);
        expect(oneLine, `${text} chip is one line`).toBe(true);
      }
    }
  });

  test("the checkbox is a 44px target at each corner of its box", async ({ page }) => {
    await open(page, "shortlist");
    const box = (await page.getByRole("checkbox", { name: "Compare Engineer 2" }).boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(43.5);
    expect(box.height).toBeGreaterThanOrEqual(43.5);
    const check = page.getByRole("checkbox", { name: "Compare Engineer 2" });
    for (const [dx, dy] of [[3, 3], [box.width - 3, 3], [3, box.height - 3], [box.width - 3, box.height - 3]]) {
      await page.mouse.click(box.x + dx, box.y + dy);
      await expect(check).toBeChecked();
      await page.mouse.click(box.x + dx, box.y + dy);
      await expect(check).not.toBeChecked();
    }
  });
});


// ---- Fix round 2 -----------------------------------------------------------------------------------

// The first suggested job has a very long title (it wraps at 390px); its row is named by it.
const LONG_ROW = /^Principal Distributed Systems Engineer/;
const REASONS = ["Pay", "Location", "Seniority", "Schedule", "Company", "Tech stack", "Posting too old", "Other"];

test.describe("Skip", () => {
  test("announces its busy state and its result with the chosen reason, from a live region outside the buttons", async ({ page }) => {
    await open(page, "shortlist", "&slow=1");
    const row = page.getByRole("article", { name: "Engineer 2" });
    await row.getByRole("button", { name: "Skip" }).click();
    await page.waitForTimeout(450);
    await page.evaluate(() => {
      (window as unknown as { __said: string[] }).__said = [];
      new MutationObserver(() => {
        for (const el of document.querySelectorAll("[role=status]")) {
          const t = el.textContent?.trim();
          if (t) (window as unknown as { __said: string[] }).__said.push(t);
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await row.getByRole("button", { name: "Pay" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said)).toContain("Skipped Engineer 2 (Pay).");
    expect(await page.evaluate(() => (window as unknown as { __said: string[] }).__said)).toContain("Saving");
  });

  test("a failed reason puts focus back on the row's Skip button, with the error announced", async ({ page }) => {
    await open(page, "shortlist", "&fail=1");
    const row = page.getByRole("article", { name: "Engineer 2" });
    await row.getByRole("button", { name: "Skip" }).press("Enter");
    await page.waitForTimeout(450);
    await row.getByRole("button", { name: "Pay" }).press("Enter");
    await failures(page, "That change could not be saved. Try again.");
    await expect(row.getByRole("button", { name: "Skip" })).toBeFocused();
  });
});

test.describe("every action once more, failing: focus is still on a visible element", () => {
  const FAILS: Array<[page: string, extra: string, name: string, act: (p: Page) => Promise<void>]> = [
    ["shortlist", "", "Shortlist", async (p) => p.getByRole("article", { name: "Engineer 2" }).getByRole("button", { name: "Shortlist" }).press("Enter")],
    ["shortlist", "", "Later", async (p) => p.getByRole("article", { name: "Engineer 2" }).getByRole("button", { name: "Later" }).press("Enter")],
    ["shortlist", "", "Skip reason", async (p) => { const r = p.getByRole("article", { name: "Engineer 2" }); await r.getByRole("button", { name: "Skip" }).press("Enter"); await p.waitForTimeout(450); await r.getByRole("button", { name: "Pay" }).press("Enter"); }],
    ["shortlist", "", "Start preparing", async (p) => p.getByRole("article", { name: "Engineer 4" }).getByRole("button", { name: "Start preparing" }).press("Enter")],
    ["shortlist", "", "Undo", async (p) => p.getByRole("article", { name: "Engineer 6" }).getByRole("button", { name: "Undo" }).press("Enter")],
    ["shortlist", "", "Add to shortlist", async (p) => p.getByRole("button", { name: "Add to shortlist" }).first().press("Enter")],
    ["shortlist", "&empty=1", "Refresh suggestions", async (p) => p.getByRole("button", { name: "Refresh suggestions" }).press("Enter")],
    ["applications", "", "Move", async (p) => { const r = p.getByRole("article", { name: "Engineer 42" }); await r.getByRole("combobox", { name: "Stage" }).click(); await p.getByRole("option", { name: "Offer", exact: true }).click(); await r.getByRole("button", { name: "Move" }).press("Enter"); }],
    ["applications", "", "Undo", async (p) => p.getByRole("article", { name: "Engineer 43" }).getByRole("button", { name: "Undo" }).press("Enter")],
    ["documents", "", "Delete permanently", async (p) => { const r = p.getByRole("article", { name: "cv-2026.pdf" }); await r.getByRole("button", { name: "Delete" }).press("Enter"); await p.waitForTimeout(450); await r.getByRole("button", { name: "Delete permanently" }).press("Enter"); }],
    ["documents", "", "Replace résumé", async (p) => { const r = p.getByRole("article", { name: "cv-2026.pdf" }); await r.getByRole("button", { name: "Use as résumé" }).press("Enter"); await p.waitForTimeout(450); await r.getByRole("button", { name: "Replace résumé" }).press("Enter"); }],
    ["looking-for", "", "Approve", async (p) => p.getByRole("button", { name: "Approve", exact: true }).press("Enter")],
    ["looking-for", "", "Decline", async (p) => p.getByRole("button", { name: "Decline" }).press("Enter")],
    ["looking-for", "", "Save", async (p) => { await p.getByRole("textbox", { name: /^Must-haves/ }).fill("x"); await p.getByRole("button", { name: "Save", exact: true }).press("Enter"); }],
    ["companies", "", "Include", async (p) => p.locator("[data-company-card]").filter({ hasText: "Company 5" }).getByRole("button", { name: "Include" }).press("Enter")],
    ["companies", "", "Refresh", async (p) => p.getByRole("button", { name: "Refresh", exact: true }).press("Enter")],
  ];
  for (const [pageName, extra, name, act] of FAILS) {
    test(`${pageName}: ${name} fails`, async ({ page }) => {
      await open(page, pageName, `${extra}&fail=1`);
      await act(page);
      await page.waitForTimeout(500);
      await visibleFocus(page, `${name} (failed)`);
    });
  }
});

test.describe("a double tap never lands on a control that moved under the finger @size", () => {
  async function doubleTapAt(page: Page, target: Locator) {
    await target.scrollIntoViewIfNeeded();
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(60);
    await page.touchscreen.tap(x, y);
  }
  async function guard(page: Page) {
    let navigated = false;
    await page.route("**/shortlist?**", async (route) => { navigated = true; await route.fulfill({ status: 200, contentType: "text/html", body: "ok" }); });
    return () => navigated;
  }
  for (const reason of REASONS) {
    for (const rowName of [LONG_ROW, "Engineer 2"] as const) {
      test(`Skip reason ${reason} on ${String(rowName).startsWith("/") ? "the long-titled row" : rowName}`, async ({ page }) => {
        test.skip(test.info().project.name !== "touch", "a touch project test");
        await open(page, "shortlist");
        const navigated = await guard(page);
        const r = page.getByRole("article", { name: rowName });
        await r.getByRole("button", { name: "Skip" }).tap();
        await page.waitForTimeout(450);
        await doubleTapAt(page, r.getByRole("button", { name: reason, exact: true }));
        await page.waitForTimeout(600);
        expect(navigated(), "no navigation").toBe(false);
        expect(page.url()).toContain("/ui-gallery/workspaces");
        expect((await named(page, "setShortlistState")).length, "one call").toBe(1);
      });
    }
  }
  for (const label of ["Shortlist", "Later"]) {
    for (const rowName of [LONG_ROW, "Engineer 2"] as const) {
      test(`${label} on ${String(rowName).startsWith("/") ? "the long-titled row" : rowName}`, async ({ page }) => {
        test.skip(test.info().project.name !== "touch", "a touch project test");
        await open(page, "shortlist");
        const navigated = await guard(page);
        await doubleTapAt(page, page.getByRole("article", { name: rowName }).getByRole("button", { name: label, exact: true }));
        await page.waitForTimeout(600);
        expect(navigated(), "no navigation").toBe(false);
        expect((await named(page, "setShortlistState")).length, "one call").toBe(1);
      });
    }
  }
  test("Undo on the agent's change", async ({ page }) => {
    test.skip(test.info().project.name !== "touch", "a touch project test");
    await open(page, "shortlist");
    const navigated = await guard(page);
    await doubleTapAt(page, page.getByRole("article", { name: "Engineer 6" }).getByRole("button", { name: "Undo" }));
    await page.waitForTimeout(600);
    expect(navigated(), "no navigation").toBe(false);
    expect((await named(page, "undoAgent")).length, "one call").toBe(1);
  });
});

test.describe("layout and live regions, round 2", () => {
  for (const width of [1440, 390]) {
    test(`the compare checkbox is level with the title's first line at ${width}px, one line or several`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "shortlist");
      for (const name of [LONG_ROW, "Engineer 2"] as const) {
        const row = page.getByRole("article", { name });
        const box = (await row.locator("input[type=checkbox]").boundingBox())!;
        const first = await row.getByRole("link").first().evaluate((a) => {
          // The title's own text lines (the text node's rects), not its box's.
          const text = document.createTreeWalker(a, NodeFilter.SHOW_TEXT).nextNode()!;
          const range = document.createRange();
          range.selectNodeContents(text);
          const rects = [...range.getClientRects()];
          return { mid: rects[0].top + rects[0].height / 2, lines: new Set(rects.map((x) => Math.round(x.top))).size };
        });
        expect(Math.abs(box.y + box.height / 2 - first.mid), `${name} (${first.lines} lines) checkbox centre against the first line`).toBeLessThanOrEqual(3);
        if (name === LONG_ROW && width === 390) expect(first.lines, "the long title wraps").toBeGreaterThan(1);
      }
    });
  }

  test("the credit banner's standing text is not in a live region; only the change is announced", async ({ page }) => {
    await open(page, "companies", "&slow=1");
    const banner = page.locator("[data-company-credit] .astryx-banner");
    expect(await banner.evaluate((el) => Boolean(el.closest("[role=status],[role=alert],[aria-live]")))).toBe(false);
    await page.evaluate(() => {
      const said: string[] = [];
      (window as unknown as { __said: string[] }).__said = said;
      new MutationObserver((records) => {
        for (const r of records) {
          const el = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest("[role=status],[role=alert],[aria-live]");
          if (el?.textContent?.trim()) said.push(el.textContent.trim());
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.waitForTimeout(800);
    const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
    expect(said.filter((t) => t.includes("Company classification paused")), "the standing text is never announced").toEqual([]);
    expect(said).toContain("Refreshing…");
    expect(said.filter((t) => t === "Loading"), "no second 'Loading' from inside the button").toEqual([]);
    // The whole sequence, nothing in between (Task 8 fix round 4: the list's standing "6 companies" count was a live
    // region and spoke when the list refreshed behind the action).
    const sequence = said.filter((t, i) => t !== said[i - 1]);
    expect(sequence, "what is announced, in order").toEqual(["Refreshing…", "Refreshed."]);
  });

  test("the companies list's standing count is plain text, not a live region", async ({ page }) => {
    await open(page, "companies");
    const standing = page.getByText(/^\d+ compan(y|ies)$/);
    await expect(standing).toBeVisible();
    expect(await standing.evaluate((el) => Boolean(el.closest("[role=status],[role=alert],[aria-live]"))), "the unfiltered count is not announced when the list refreshes").toBe(false);
  });

  test("Save has the same box before, during and after a save, with and without a proposal waiting, and across Approve", async ({ page }) => {
    const samples = async (act: () => Promise<void>) => {
      await page.evaluate(() => {
        const out: string[] = [];
        (window as unknown as { __boxes: string[] }).__boxes = out;
        const tick = () => {
          const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Save");
          if (b) { const r = b.getBoundingClientRect(); out.push(`${r.width.toFixed(1)}x${r.height.toFixed(1)}`); }
          requestAnimationFrame(tick);
        };
        tick();
      });
      await act();
      await page.waitForTimeout(600);
      return [...new Set(await page.evaluate(() => (window as unknown as { __boxes: string[] }).__boxes))];
    };
    // Saving with no proposal waiting.
    await open(page, "looking-for", "&empty=1");
    await page.getByRole("textbox", { name: /^Must-haves/ }).fill("Go");
    expect(await samples(() => page.getByRole("button", { name: "Save", exact: true }).click()), "no proposal").toHaveLength(1);
    // Saving with one waiting (Save is secondary), then the same button after Approve (it becomes primary).
    await open(page, "looking-for");
    await page.getByRole("textbox", { name: /^Must-haves/ }).fill("Go");
    expect(await samples(() => page.getByRole("button", { name: "Save", exact: true }).click()), "a proposal waiting").toHaveLength(1);
    await open(page, "looking-for");
    expect(await samples(() => page.getByRole("button", { name: "Approve", exact: true }).click()), "across Approve").toHaveLength(1);
  });
});

// ---- Main's #88, moved to Astryx in the merge: documents from a shortlist row, and reading them on /documents ----

const GENERATION_REFUSED = "You’ve used this month’s generations. They reset next month.";
const DETAILS_PENDING = "Job details are being prepared. Try again shortly.";
const REPLACE_RESUME = "Replace the résumé you have for this job? It uses one generation from your monthly allowance.";
const documentsOf = (row: Locator, title: string) => row.getByRole("group", { name: `Documents for ${title}` });
// A document button holds every label it ever shows, the others hidden, so its box never changes (StableLabel): what
// a reader sees is the text that is drawn, which is what innerText reads.
const WORDS_SHOWN = { useInnerText: true } as const;

test.describe("a shortlist row's documents", () => {
  test("Generate résumé sends the job and document once; the row then offers Regenerate and View documents, with focus kept", async ({ page }) => {
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 2" });
    const group = documentsOf(row, "Engineer 2");
    await expect(group.getByRole("button")).toHaveText(["Generate résumé", "Generate cover letter"], WORDS_SHOWN);
    await expect(group.getByRole("link", { name: "View documents" })).toHaveCount(0);
    await group.getByRole("button", { name: "Generate résumé" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => named(page, "generateDocument")).toEqual([{ name: "generateDocument", args: ["gh:acme:2", "resume"] }]);
    await expect(group.getByRole("button", { name: "Regenerate résumé" })).toBeFocused();
    await expect(group.getByRole("button", { name: "Generate cover letter" })).toBeVisible();
    await expect(group.getByRole("link", { name: "View documents" })).toHaveAttribute("href", "/documents");
    await expect(page.getByRole("alert").filter({ hasText: /./ })).toHaveCount(0);
  });

  test("Regenerate asks first: focus goes to Cancel, Cancel returns it and sends nothing, confirming sends one generation", async ({ page }) => {
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 3" });
    const group = documentsOf(row, "Engineer 3");
    await expect(group.getByRole("button")).toHaveText(["Regenerate résumé", "Generate cover letter"], WORDS_SHOWN);
    await expect(group.getByRole("link", { name: "View documents" })).toHaveAttribute("href", "/documents");
    await group.getByRole("button", { name: "Regenerate résumé" }).focus();
    await page.keyboard.press("Enter");
    await expect(row.getByText(REPLACE_RESUME)).toBeVisible();
    await expect(row.getByRole("button", { name: "Cancel" })).toBeFocused();
    // The confirmation takes the documents' place: only one of the two is ever shown.
    await expect(group).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(row.getByText(REPLACE_RESUME)).toHaveCount(0);
    await expect(group.getByRole("button", { name: "Regenerate résumé" })).toBeFocused();
    expect(await named(page, "generateDocument")).toEqual([]);
    await waitArmed(page);
    await page.keyboard.press("Enter");
    await waitArmed(page);
    await row.getByRole("button", { name: "Regenerate", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => named(page, "generateDocument")).toEqual([{ name: "generateDocument", args: ["gh:acme:3", "resume"] }]);
    await expect(row.getByText(REPLACE_RESUME)).toHaveCount(0);
    await expect(group.getByRole("button", { name: "Regenerate résumé" })).toBeFocused();
  });

  test("while a generation is starting its button is busy and says what is being written; a second press sends nothing", async ({ page }) => {
    await open(page, "shortlist", "&slow=1");
    const row = page.getByRole("article", { name: "Engineer 2" });
    const group = documentsOf(row, "Engineer 2");
    const button = group.getByRole("button").first();
    const before = (await button.boundingBox())!;
    await button.click();
    await expect(button).toHaveAttribute("aria-busy", "true");
    await expect(row.getByRole("status").filter({ hasText: "Generating the résumé" })).toBeAttached();
    // The other document's button is not busy.
    await expect(group.getByRole("button").nth(1)).not.toHaveAttribute("aria-busy", "true");
    const busy = (await button.boundingBox())!;
    expect(Math.abs(busy.width - before.width), "the busy button keeps its width").toBeLessThanOrEqual(0.5);
    expect(Math.abs(busy.height - before.height), "the busy button keeps its height").toBeLessThanOrEqual(0.5);
    await waitArmed(page);
    await button.click({ force: true });
    await expect(group.getByRole("button", { name: "Regenerate résumé" })).toBeVisible();
    await page.waitForTimeout(300);
    expect((await named(page, "generateDocument")).length).toBe(1);
    await expect(row.getByText(REPLACE_RESUME)).toHaveCount(0);
  });

  // Task M fix round 1, D9: the busy button showed a spinner alone, and "Generate" becoming "Regenerate" moved the
  // button beside it about 13px. It keeps words on the page, and no box in the row moves from idle to busy to done.
  for (const width of [1440, 390]) {
    test(`at ${width}: a busy document button keeps words on the page, and no button in its row moves from idle through busy to done`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "shortlist", "&slow=1");
      const row = page.getByRole("article", { name: "Engineer 2" });
      const group = documentsOf(row, "Engineer 2");
      const [resume, cover] = [group.getByRole("button").first(), group.getByRole("button").nth(1)];
      // Each button's box on the page (not in the viewport: a press scrolls its button into view).
      const boxes = () =>
        group.getByRole("button").evaluateAll((buttons) =>
          buttons.slice(0, 2).map((button) => {
            const b = button.getBoundingClientRect();
            return [b.x + window.scrollX, b.y + window.scrollY, b.width, b.height].map((n) => Math.round(n * 2) / 2);
          }),
        );
      // The words that are drawn: in the button's box, visible, opaque, and what is on top at their own middle.
      const drawn = (button: Locator) =>
        button.evaluate((el) => {
          const words = [...el.querySelectorAll<HTMLElement>("*")].filter((n) => n.children.length === 0 && n.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && (n.innerText ?? "").trim() !== "");
          return words.map((n) => {
            const box = n.getBoundingClientRect();
            const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            let opacity = 1;
            for (let at: Element | null = n; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
            return { text: n.innerText.trim(), onTop: top === n || n.contains(top), opacity, inside: box.x >= el.getBoundingClientRect().x - 0.5 && box.right <= el.getBoundingClientRect().right + 0.5 };
          });
        });
      await expect(group.getByRole("button")).toHaveText(["Generate résumé", "Generate cover letter"], WORDS_SHOWN);
      const idle = await boxes();
      await resume.click();
      await expect(resume).toHaveAttribute("aria-busy", "true");
      await expect(resume).toHaveText("Generating résumé…", WORDS_SHOWN);
      expect(await drawn(resume), "the busy button's words are drawn, whole and on top").toEqual([{ text: "Generating résumé…", onTop: true, opacity: 1, inside: true }]);
      await expect(resume).toHaveAccessibleName("Generating résumé…");
      await expect(cover, "the button beside it is not busy").toHaveText("Generate cover letter", WORDS_SHOWN);
      await expect(cover).not.toHaveAttribute("aria-busy", "true");
      expect(await boxes(), "busy: both buttons where they were").toEqual(idle);
      await expect(group.getByRole("button")).toHaveText(["Regenerate résumé", "Generate cover letter"], WORDS_SHOWN);
      await expect(resume).not.toHaveAttribute("aria-busy", "true");
      expect(await drawn(resume)).toEqual([{ text: "Regenerate résumé", onTop: true, opacity: 1, inside: true }]);
      expect(await boxes(), "done: both buttons where they were").toEqual(idle);
      // The row's own height did not change under the buttons either, at this width, until View documents joined them.
      await expect(group.getByRole("link", { name: "View documents" })).toBeVisible();
      expect((await boxes())[0], "the pressed button, with View documents in the row").toEqual(idle[0]);
    });
  }

  test("a refused generation shows the route's own words in an error alert in its row, and the row still offers Generate", async ({ page }) => {
    await open(page, "shortlist", "&fail=1");
    const row = page.getByRole("article", { name: "Engineer 2" });
    await documentsOf(row, "Engineer 2").getByRole("button", { name: "Generate cover letter" }).click();
    await failures(page, GENERATION_REFUSED);
    await expect(row.locator('.astryx-banner[data-status="error"]').filter({ hasText: GENERATION_REFUSED })).toHaveCount(1);
    await expect(page.locator('.astryx-banner[data-status="error"]')).toHaveCount(1);
    await expect(documentsOf(row, "Engineer 2").getByRole("button")).toHaveText(["Generate résumé", "Generate cover letter"], WORDS_SHOWN);
    expect(await named(page, "generateDocument")).toEqual([{ name: "generateDocument", args: ["gh:acme:2", "cover"] }]);
    await focusIsReal(page);
  });

  test("a posting whose details are still being fetched says so as a status in its row, never as an alert", async ({ page }) => {
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 4" });
    await documentsOf(row, "Engineer 4").getByRole("button", { name: "Generate résumé" }).click();
    await expect(row.getByRole("status").filter({ hasText: DETAILS_PENDING })).toBeVisible();
    await expect(row.locator(".astryx-banner").filter({ hasText: DETAILS_PENDING })).toHaveAttribute("data-status", "info");
    await expect(page.getByRole("alert").filter({ hasText: /./ })).toHaveCount(0);
    await expect(page.locator('.astryx-banner[data-status="error"]')).toHaveCount(0);
    // Nothing started: the row still offers Generate, and a later press clears the note.
    await expect(documentsOf(row, "Engineer 4").getByRole("button")).toHaveText(["Generate résumé", "Generate cover letter"], WORDS_SHOWN);
    await focusIsReal(page);
  });

  test("a skipped job with a closed posting offers no documents", async ({ page }) => {
    await open(page, "shortlist");
    await page.getByRole("button", { name: /^Skipped/ }).click();
    const row = page.getByRole("article", { name: "Engineer 5" });
    await expect(row).toBeVisible();
    await expect(row.getByRole("group", { name: /^Documents for/ })).toHaveCount(0);
    await expect(page.getByRole("group", { name: /^Documents for/ })).toHaveCount(5);
  });

  test("the confirmation's two buttons are 44px and stay inside the row at 390 @size", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await open(page, "shortlist");
    const row = page.getByRole("article", { name: "Engineer 3" });
    await documentsOf(row, "Engineer 3").getByRole("button", { name: "Regenerate résumé" }).click();
    await expect(row.getByText(REPLACE_RESUME)).toBeVisible();
    const edge = (await row.boundingBox())!;
    for (const name of ["Regenerate", "Cancel"]) {
      const b = (await row.getByRole("button", { name, exact: true }).boundingBox())!;
      expect(b.height, `${name} height`).toBeGreaterThanOrEqual(44);
      expect(b.width, `${name} width`).toBeGreaterThanOrEqual(44);
      expect(b.x, `${name} starts inside the row`).toBeGreaterThanOrEqual(edge.x);
      expect(b.x + b.width, `${name} ends inside the row`).toBeLessThanOrEqual(edge.x + edge.width + 0.5);
    }
    const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw);
  });

  test("a double tap on Generate sends one generation and opens no confirmation; one on the confirmation's Regenerate sends one @size", async ({ page }) => {
    test.skip(test.info().project.name !== "touch", "a touch project test");
    const doubleTap = async (target: Locator) => {
      await target.scrollIntoViewIfNeeded();
      const box = (await target.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(60);
      await page.touchscreen.tap(x, y);
    };
    await open(page, "shortlist");
    const two = page.getByRole("article", { name: "Engineer 2" });
    await doubleTap(documentsOf(two, "Engineer 2").getByRole("button", { name: "Generate résumé" }));
    await page.waitForTimeout(700);
    expect(await named(page, "generateDocument")).toEqual([{ name: "generateDocument", args: ["gh:acme:2", "resume"] }]);
    await expect(two.getByText(REPLACE_RESUME)).toHaveCount(0);

    await open(page, "shortlist");
    const three = page.getByRole("article", { name: "Engineer 3" });
    await documentsOf(three, "Engineer 3").getByRole("button", { name: "Regenerate résumé" }).tap();
    await expect(three.getByText(REPLACE_RESUME)).toBeVisible();
    await waitArmed(page);
    await doubleTap(three.getByRole("button", { name: "Regenerate", exact: true }));
    await page.waitForTimeout(700);
    // One generation, of the résumé: the second tap neither repeats it nor starts the cover letter that moved under the finger.
    expect(await named(page, "generateDocument")).toEqual([{ name: "generateDocument", args: ["gh:acme:3", "resume"] }]);
    await expect(three.getByText(REPLACE_RESUME)).toHaveCount(0);
  });
});

test.describe("a generated document on /documents", () => {
  const generatedRow = (page: Page, n: number) => page.getByRole("list", { name: "Generated documents" }).getByRole("listitem").nth(n);

  test("View résumé reads the job's documents once and shows the text; the cover letter comes from the same read; Hide closes", async ({ page }) => {
    await open(page, "documents");
    const row = generatedRow(page, 0);
    const view = row.getByRole("button", { name: "View résumé" });
    await expect(view).toHaveAttribute("aria-expanded", "false");
    expect(await named(page, "readGeneratedDocument")).toEqual([]);
    const closed = (await view.boundingBox())!;
    await view.click();
    const text = row.getByRole("region", { name: /: résumé text$/ });
    await expect(text).toContainText("Led a platform team of six.");
    const hide = row.getByRole("button", { name: "Hide résumé" });
    await expect(hide).toHaveAttribute("aria-expanded", "true");
    await expect(hide).toBeFocused();
    const opened = (await hide.boundingBox())!;
    expect(Math.abs(opened.width - closed.width), "View and Hide are one size").toBeLessThanOrEqual(0.5);
    expect(await named(page, "readGeneratedDocument")).toEqual([{ name: "readGeneratedDocument", args: ["gh:acme:51"] }]);
    await row.getByRole("button", { name: "View cover letter" }).click();
    await expect(row.getByRole("region", { name: /: cover letter text$/ })).toContainText("Dear Hiring Manager,");
    await expect(row.getByRole("region", { name: /: résumé text$/ })).toHaveCount(0);
    await expect(row.getByRole("button", { name: "View résumé" })).toHaveAttribute("aria-expanded", "false");
    expect((await named(page, "readGeneratedDocument")).length).toBe(1);
    await row.getByRole("button", { name: "Hide cover letter" }).click();
    await expect(row.getByRole("region")).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
  });

  test("Download PDF saves a file named for the job, and Copy puts the text on the clipboard and says so", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, "documents");
    const row = generatedRow(page, 1);
    // This job has a résumé only.
    await expect(row.getByRole("button", { name: "View cover letter" })).toHaveCount(0);
    await row.getByRole("button", { name: "View résumé" }).click();
    await expect(row.getByRole("region", { name: /: résumé text$/ })).toBeVisible();
    const download = page.waitForEvent("download");
    await row.getByRole("button", { name: "Download PDF" }).click();
    expect((await download).suggestedFilename()).toBe("Resume - Acme Systems - Engineer 52.pdf");
    const copy = row.getByRole("button", { name: "Copy", exact: true });
    const before = (await copy.boundingBox())!;
    await copy.click();
    const copied = row.getByRole("button", { name: "Copied", exact: true });
    await expect(copied).toBeVisible();
    await expect(row.getByRole("status").filter({ hasText: "Copied to the clipboard." })).toBeAttached();
    const after = (await copied.boundingBox())!;
    expect(Math.abs(after.width - before.width), "Copy and Copied are one size").toBeLessThanOrEqual(0.5);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Ada Lovelace");
    await focusIsReal(page);
  });

  test("a copy the browser refuses says so in an error alert beside the buttons", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } });
    });
    await open(page, "documents");
    const row = generatedRow(page, 1);
    await row.getByRole("button", { name: "View résumé" }).click();
    await row.getByRole("button", { name: "Copy", exact: true }).click();
    await failures(page, "Copying didn't work here. Select the text instead.");
    await expect(row.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  });

  test("a document that cannot be opened says so in an error alert, with nothing to download", async ({ page }) => {
    await open(page, "documents", "&fail=1");
    const row = generatedRow(page, 0);
    await row.getByRole("button", { name: "View résumé" }).click();
    await failures(page, "That document could not be opened. Try again.");
    await expect(row.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Hide résumé" })).toBeFocused();
  });

  for (const width of [390, 1440]) {
    test(`at ${width} the open text scrolls inside its own box, takes focus with the theme's ring, and nothing scrolls sideways`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "documents");
      const row = generatedRow(page, 0);
      await row.getByRole("button", { name: "View résumé" }).click();
      const text = row.getByRole("region", { name: /: résumé text$/ });
      await expect(text).toBeVisible();
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw).toBeLessThanOrEqual(cw);
      const inside = await row.evaluate((root) => {
        const edge = root.getBoundingClientRect().right + 0.5;
        return [...root.querySelectorAll<HTMLElement>("*")].filter((el) => el.offsetWidth > 0 && el.getBoundingClientRect().right > edge).map((el) => el.tagName);
      });
      expect(inside, "everything inside the row").toEqual([]);
      // Reached with Tab after the row's buttons, with the palette's focus ring.
      await row.getByRole("button", { name: "Hide résumé" }).focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(text).toBeFocused();
      const ring = await text.evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: parseFloat(getComputedStyle(el).outlineWidth) }));
      expect(ring.style).toBe("solid");
      expect(ring.width).toBeGreaterThanOrEqual(2);
    });
  }
});

for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
  test.describe(`documents from main, palette sweep (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    });
    const sweeps = async (page: Page, state: string) => {
      await page.waitForTimeout(450); // a colour transition or a fade has settled
      expect(await offPaletteColours(page, m), `${state}: palette`).toEqual([]);
      const reading = await unreadableText(page);
      expect(reading.failures, `${state}: reading`).toEqual([]);
      expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
    };

    test("a shortlist row's confirmation, its busy button, a refusal and the still-fetching note", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "shortlist");
      const three = page.getByRole("article", { name: "Engineer 3" });
      await documentsOf(three, "Engineer 3").getByRole("button", { name: "Regenerate résumé" }).click();
      await expect(three.getByText(REPLACE_RESUME)).toBeVisible();
      await sweeps(page, "the confirmation");
      const four = page.getByRole("article", { name: "Engineer 4" });
      await documentsOf(four, "Engineer 4").getByRole("button", { name: "Generate résumé" }).click();
      await expect(four.getByRole("status").filter({ hasText: DETAILS_PENDING })).toBeVisible();
      await sweeps(page, "the still-fetching note");
      await open(page, "shortlist", "&fail=1");
      await documentsOf(page.getByRole("article", { name: "Engineer 2" }), "Engineer 2").getByRole("button", { name: "Generate résumé" }).click();
      await failures(page, GENERATION_REFUSED);
      await sweeps(page, "a refusal");
    });

    test("a generated résumé and cover letter open on /documents, and a document that cannot be opened", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "documents");
      const row = page.getByRole("list", { name: "Generated documents" }).getByRole("listitem").first();
      await row.getByRole("button", { name: "View résumé" }).click();
      await expect(row.getByRole("region", { name: /: résumé text$/ })).toBeVisible();
      await sweeps(page, "résumé open");
      await row.getByRole("button", { name: "View cover letter" }).click();
      await expect(row.getByRole("region", { name: /: cover letter text$/ })).toBeVisible();
      await sweeps(page, "cover letter open");
      await open(page, "documents", "&fail=1");
      await page.getByRole("list", { name: "Generated documents" }).getByRole("listitem").first().getByRole("button", { name: "View résumé" }).click();
      await failures(page, "That document could not be opened. Try again.");
      await sweeps(page, "a failed read");
    });

    test("the invite dialog", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "shortlist");
      await page.getByRole("button", { name: /^Account/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await sweeps(page, "the account menu");
      await page.getByRole("menuitem", { name: "Invite" }).click();
      const dialog = page.getByRole("dialog", { name: "Invite someone to Rolefit" });
      await expect(dialog.getByText("3 of 5 invites left")).toBeVisible();
      await sweeps(page, "the invite dialog");
    });
  });
}

// ---- The account menu's invite dialog. It was driven from the board harness, which hosted the signed-in header
// until main's #88 made the board public-only; the workspaces harness has the signed-in header and stub invite actions. ----

/**
 * The dialog fits the viewport, and every visible control in it can be brought into view by
 * the mouse wheel over the dialog (a user's scroll: scrollIntoView would also scroll a
 * container that clips its content without letting anyone scroll it) and then pressed.
 */
async function expectDialogReachable(page: Page, dialog: Locator) {
  const viewport = page.viewportSize()!;
  await page.waitForTimeout(300);
  const d = (await dialog.boundingBox())!;
  expect(d.y, "dialog top").toBeGreaterThanOrEqual(-0.5);
  expect(d.x, "dialog left").toBeGreaterThanOrEqual(-0.5);
  expect(d.y + d.height, "dialog bottom").toBeLessThanOrEqual(viewport.height + 0.5);
  expect(d.x + d.width, "dialog right").toBeLessThanOrEqual(viewport.width + 0.5);
  const focusables = dialog.locator('button:not([disabled]), a[href], input:not([type="hidden"]), textarea, [role="radio"]');
  const n = await focusables.count();
  expect(n).toBeGreaterThan(2);
  // Start from the top of the dialog's content, then go down through the controls in order.
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  for (let tries = 0; tries < 10; tries++) await page.mouse.wheel(0, -400);
  await page.waitForTimeout(100);
  // In view: its box lies inside the dialog's box (so the user's scroll, not a script's, put it there).
  const inView = async (el: Locator) => {
    const b = await el.boundingBox();
    return b != null && b.y >= d.y - 0.5 && b.y + b.height <= d.y + d.height + 0.5 && b.y + b.height <= viewport.height + 0.5;
  };
  for (let i = 0; i < n; i++) {
    const el = focusables.nth(i);
    // Visually hidden controls (a popover's fallback close) are reached through their labels or keys.
    if (await el.evaluate((node) => (node as HTMLElement).offsetWidth <= 1 || (node as HTMLElement).closest("[hidden]") !== null)) continue;
    await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
    for (let tries = 0; tries < 30 && !(await inView(el)); tries++) {
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(30);
    }
    const name = await el.evaluate((node) => node.getAttribute("aria-label") || node.textContent || node.tagName);
    expect(await inView(el), `control ${i} (${name}) scrolls into view by wheel`).toBe(true);
    // ...and would take a press there (Playwright's own hit check, without acting).
    await el.hover({ trial: true, timeout: 2_000 }); // receives the pointer there (an aria-disabled Send counts too)
  }
  // Back to the top: the title and Close are reachable.
  for (let tries = 0; tries < 30; tries++) await page.mouse.wheel(0, -200);
}

test.describe("the invite dialog", () => {
  test("opened from the account menu, focus held inside, real typing posted, Escape and Close return focus to the account button", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "shortlist");
    const account = page.getByRole("button", { name: /^Account/ });
    const openInvite = async () => {
      await account.click();
      await page.getByRole("menuitem", { name: "Invite" }).click();
      const dialog = page.getByRole("dialog", { name: "Invite someone to Rolefit" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText("3 of 5 invites left")).toBeVisible();
      await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      return dialog;
    };
    let dialog = await openInvite();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    const emails = dialog.getByRole("textbox", { name: "Email addresses" });
    await emails.click();
    await page.keyboard.type("ada@example.com, grace@example.com");
    await expect(emails).toHaveValue("ada@example.com, grace@example.com");
    await dialog.getByRole("button", { name: "Send invites" }).click();
    await expect(dialog.getByText("grace@example.com")).toBeVisible();
    expect(await posted(page)).toEqual([{ name: "sendInvites", args: ["ada@example.com, grace@example.com"] }]);
    await expect(dialog.getByText("1 of 5 invites left")).toBeVisible();
    // Generate a code: the copy buttons are there, 44px.
    await dialog.getByRole("button", { name: "Generate code" }).click();
    const copy = dialog.getByRole("button", { name: "Copy RF-TEST-0001" });
    await expect(copy).toBeVisible();
    expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // Passing a button shows its tooltip, and while a tooltip is up Escape closes the tooltip first
    // (Astryx, WCAG 1.4.13). At a person's pace it has gone by the next press.
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(account).toBeFocused();

    dialog = await openInvite();
    await dialog.getByRole("button", { name: /close/i }).click();
    await expect(dialog).toBeHidden();
    await expect(account).toBeFocused();
  });

  for (const viewport of [{ width: 390, height: 300 }, { width: 1024, height: 400 }]) {
    test(`in a ${viewport.width}x${viewport.height} viewport it stays inside it and scrolls its content`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "shortlist");
      await page.setViewportSize(viewport);
      await page.getByRole("button", { name: /^Account/ }).click();
      await page.getByRole("menuitem", { name: "Invite" }).click();
      const invite = page.getByRole("dialog", { name: "Invite someone to Rolefit" });
      await expect(invite.getByText("3 of 5 invites left")).toBeVisible();
      await expectDialogReachable(page, invite);
      await invite.getByRole("button", { name: "Generate code" }).click();
      await expect(invite.getByRole("button", { name: "Copy RF-TEST-0001" })).toBeAttached();
      await expectDialogReachable(page, invite);
      await invite.getByRole("button", { name: /close/i }).click();
      await expect(invite).toBeHidden();
    });
  }
});

for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
  test(`the board's "Include older live jobs" checkbox has no fill of its own and draws its box (${scheme})`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ colorScheme: scheme });
    await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    const page = await context.newPage();
    await page.goto("/ui-gallery/board", { waitUntil: "networkidle" });
    const box = page.getByRole("checkbox", { name: "Include older live jobs" });
    expect(await box.evaluate((el) => getComputedStyle(el).backgroundColor), "the native input's fill").toMatch(/rgba\(0, 0, 0, 0\)/);
    const n = Number.parseInt(palette.focus[m].slice(1), 16);
    await box.check({ force: true });
    // Its fill is a transition: wait for it to arrive.
    await expect.poll(() => box.evaluate((el) => getComputedStyle(el.closest(".astryx-checkbox-input")!.querySelector(".astryx-checkbox-indicator")!).backgroundColor), { timeout: 3000 })
      .toBe(`rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`);
    await context.close();
  });
}

// Task 8 fix round 3: a failure shows beside the control that failed, inside the viewport, and the control does not move.
test.describe("a failed action's alert sits beside its control @size", () => {
  const isTouch = () => test.info().project.name === "touch";
  /** The most the alert's near edge may be from the pressed control's near edge: the alert follows its action row (a row gap, 12px, in the layouts). */
  const NEAR = 48;
  type Fail = {
    page: string;
    extra?: string;
    name: string;
    text: string;
    /** Everything before the press (opening a picker, choosing a stage, choosing a file). */
    prepare?: (p: Page) => Promise<void>;
    /** The control that is pressed. */
    control: (p: Page) => Locator;
    /** The control that holds focus afterwards when the pressed one goes (a Skip reason closes its picker). */
    after?: (p: Page) => Locator;
  };
  const SAVE_FAILED = "That change could not be saved. Try again.";
  const row = (p: Page, name: string | RegExp) => p.getByRole("article", { name });
  const FAILS: Fail[] = [
    { page: "shortlist", name: "Shortlist", text: SAVE_FAILED, control: (p) => row(p, "Engineer 2").getByRole("button", { name: "Shortlist" }) },
    { page: "shortlist", name: "Later", text: SAVE_FAILED, control: (p) => row(p, "Engineer 2").getByRole("button", { name: "Later" }) },
    {
      page: "shortlist", name: "Skip reason", text: SAVE_FAILED,
      prepare: async (p) => { await row(p, "Engineer 2").getByRole("button", { name: "Skip" }).click(); await p.waitForTimeout(450); },
      control: (p) => row(p, "Engineer 2").getByRole("button", { name: "Pay", exact: true }),
      after: (p) => row(p, "Engineer 2").getByRole("button", { name: "Skip" }),
    },
    { page: "shortlist", name: "Start preparing", text: "That job could not be added to your applications. Try again.", control: (p) => row(p, "Engineer 4").getByRole("button", { name: "Start preparing" }) },
    { page: "shortlist", name: "Undo (shortlist)", text: "Undo failed. Try again.", control: (p) => row(p, "Engineer 6").getByRole("button", { name: "Undo" }) },
    { page: "shortlist", name: "Add to shortlist", text: SAVE_FAILED, control: (p) => p.getByRole("button", { name: "Add to shortlist" }).first() },
    { page: "shortlist", extra: "&empty=1", name: "Refresh suggestions", text: "Suggestions could not be refreshed. Try again.", control: (p) => p.getByRole("button", { name: "Refresh suggestions" }) },
    {
      page: "applications", name: "Move", text: "That move could not be saved. Try again.",
      prepare: async (p) => { const r = row(p, "Engineer 42"); await r.getByRole("combobox", { name: "Stage" }).click(); await p.getByRole("option", { name: "Offer", exact: true }).click(); },
      control: (p) => row(p, "Engineer 42").getByRole("button", { name: "Move" }),
    },
    {
      page: "applications", name: "Add note", text: "That note could not be saved. Try again.",
      prepare: async (p) => { await row(p, "Engineer 42").getByRole("textbox", { name: "Add a note" }).fill("A note"); },
      control: (p) => row(p, "Engineer 42").getByRole("button", { name: "Add note" }),
    },
    { page: "applications", name: "Undo (applications)", text: "Undo failed. Try again.", control: (p) => row(p, "Engineer 43").getByRole("button", { name: "Undo" }) },
    {
      page: "documents", name: "Upload", text: "That upload did not go through. Try again.",
      prepare: async (p) => {
        await p.getByLabel("Add a file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
      },
      control: (p) => p.getByRole("button", { name: "Upload", exact: true }),
    },
    {
      page: "documents", name: "Delete permanently", text: SAVE_FAILED,
      prepare: async (p) => { await row(p, "cv-2026.pdf").getByRole("button", { name: "Delete" }).click(); await p.waitForTimeout(450); },
      control: (p) => row(p, "cv-2026.pdf").getByRole("button", { name: "Delete permanently" }),
      after: (p) => row(p, "cv-2026.pdf").getByRole("button", { name: "Delete", exact: true }),
    },
    {
      page: "documents", name: "Restore this version", text: SAVE_FAILED,
      prepare: async (p) => { await p.getByRole("list", { name: "Earlier résumés" }).getByRole("listitem").first().getByRole("button", { name: "Restore", exact: true }).click(); await p.waitForTimeout(450); },
      control: (p) => p.getByRole("button", { name: "Restore this version" }),
      after: (p) => p.getByRole("list", { name: "Earlier résumés" }).getByRole("listitem").first().getByRole("button", { name: "Restore", exact: true }),
    },
    { page: "looking-for", name: "Approve", text: SAVE_FAILED, control: (p) => p.getByRole("button", { name: "Approve", exact: true }) },
    { page: "looking-for", name: "Decline", text: SAVE_FAILED, control: (p) => p.getByRole("button", { name: "Decline" }) },
    {
      page: "looking-for", name: "Save", text: SAVE_FAILED,
      prepare: async (p) => { await p.getByRole("textbox", { name: /^Must-haves/ }).fill("x"); },
      control: (p) => p.getByRole("button", { name: "Save", exact: true }),
    },
    {
      page: "looking-for", name: "Restore (memo version)", text: SAVE_FAILED,
      control: (p) => p.getByRole("list", { name: "Versions" }).getByRole("button", { name: "Restore" }).first(),
    },
    { page: "companies", name: "Include", text: SAVE_FAILED, control: (p) => p.locator("[data-company-card]").filter({ hasText: "Company 5" }).getByRole("button", { name: "Include" }) },
    { page: "companies", name: "Refresh", text: "Refresh failed. Try again.", control: (p) => p.getByRole("button", { name: "Refresh", exact: true }) },
  ];
  // Where the pressed control sits when it is pressed: the middle of the window, and flush with the bottom edge, where
  // an alert below it starts out of sight (Task 8 fix round 4: only the centred case was run, which hid the cut-off).
  for (const place of ["centred", "at the bottom edge"] as const) {
    for (const f of FAILS) {
      test(`${f.page}: ${f.name}${place === "centred" ? "" : ` ${place}`}`, async ({ page }) => {
        if (!isTouch()) await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, f.page, `${f.extra ?? ""}&fail=1`);
        await f.prepare?.(page);
        const control = f.control(page);
        if (place === "centred") {
          await control.evaluate((el) => el.scrollIntoView({ block: "center" }));
        } else {
          // Flush with the window's bottom edge: the window is made as tall as the control's lower edge (a few pixels over),
          // with the control in view, so the alert below it starts out of sight.
          await control.evaluate((el) => el.scrollIntoView({ block: "center" }));
          const b = (await control.boundingBox())!;
          const size = page.viewportSize()!;
          await page.setViewportSize({ width: size.width, height: Math.ceil(b.y + b.height + 4) });
          await control.evaluate((el) => el.scrollIntoView({ block: "end" }));
        }
        await page.waitForTimeout(400); // the layout settles after a chosen option or a typed note
        const viewport = page.viewportSize()!;
        const scrolled = () => page.evaluate(() => window.scrollY);
        const beforeScroll = await scrolled();
        const before = (await control.boundingBox())!;
        expect(before.y, "the pressed control starts in the viewport").toBeGreaterThanOrEqual(0);
        expect(before.y + before.height, "the pressed control starts in the viewport").toBeLessThanOrEqual(viewport.height);
        if (place !== "centred") expect(viewport.height - (before.y + before.height), "the pressed control is flush with the bottom of the window").toBeLessThanOrEqual(16);
        if (isTouch()) await page.touchscreen.tap(before.x + before.width / 2, before.y + before.height / 2);
        else await control.click();
        const banner = page.locator('.astryx-banner[data-status="error"]').filter({ hasText: f.text }).first();
        await expect(banner, `an error-tone alert saying "${f.text}"`).toBeVisible();
        await expect(page.getByRole("alert").filter({ hasText: f.text }).first()).toBeAttached();
        await page.waitForTimeout(300);
        const alert = (await banner.boundingBox())!;
        // Inside the viewport, whole, without the test scrolling it there.
        expect(alert.y, "the alert starts below the top of the viewport").toBeGreaterThanOrEqual(0);
        expect(alert.y + alert.height, "the alert ends above the bottom of the viewport").toBeLessThanOrEqual(viewport.height);
        // Beside the control: the gap between the nearer edges is small.
        const anchor = f.after ? (await f.after(page).boundingBox())! : before;
        const after = f.after ? anchor : (await control.boundingBox())!;
        const gap = alert.y >= after.y + after.height ? alert.y - (after.y + after.height) : after.y >= alert.y + alert.height ? after.y - (alert.y + alert.height) : 0;
        expect(gap, `the alert is ${Math.round(gap)}px from the control (at most ${NEAR})`).toBeLessThanOrEqual(NEAR);
        // The pressed control did not move within the document (the page may have scrolled to show the alert, so the
        // document's coordinates are compared, not the window's); a control the press removes is not measured.
        if (!f.after) {
          const afterScroll = await scrolled();
          expect(after.x, "x").toBeCloseTo(before.x, 0);
          expect(after.y + afterScroll, "y in the document").toBeCloseTo(before.y + beforeScroll, 0);
          expect(after.width, "width").toBeCloseTo(before.width, 0);
          expect(after.height, "height").toBeCloseTo(before.height, 0);
          await expect(control, "focus stays on the pressed control").toBeFocused();
        } else {
          await expect(f.after(page), "focus is back on the control that took its place").toBeFocused();
        }
      });
    }
  }

  // A second failure of the same action: the alert is taken out when the press starts and a new one put in when it
  // fails, so a screen reader hears it again (a MutationObserver counts the insertions; an unchanged node adds none).
  for (const f of FAILS.filter((x) => !x.after)) {
    test(`${f.page}: ${f.name}, failing twice, puts in a new alert each time`, async ({ page }) => {
      if (!isTouch()) await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, f.page, `${f.extra ?? ""}&fail=1`);
      await f.prepare?.(page);
      const control = f.control(page);
      await control.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(400);
      const press = async () => {
        const b = (await control.boundingBox())!;
        if (isTouch()) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
        else await control.click();
      };
      const banner = page.locator('.astryx-banner[data-status="error"]').filter({ hasText: f.text }).first();
      await page.evaluate(() => {
        const w = window as unknown as { __added: number };
        w.__added = 0;
        new MutationObserver((records) => {
          for (const r of records) for (const n of r.addedNodes) {
            if (n instanceof Element && (n.matches('.astryx-banner[data-status="error"]') || n.querySelector('.astryx-banner[data-status="error"]'))) w.__added++;
          }
        }).observe(document.body, { subtree: true, childList: true });
      });
      await press();
      await expect(banner).toBeVisible();
      const first = await banner.elementHandle();
      const added = () => page.evaluate(() => (window as unknown as { __added: number }).__added);
      expect(await added(), "one alert for the first failure").toBe(1);
      await page.waitForTimeout(600); // past the double-press guard
      await f.prepare?.(page); // a failed Move puts its stage back, so it is chosen again
      await press();
      await expect(banner).toBeVisible();
      await page.waitForTimeout(300);
      expect(await first!.evaluate((el) => el.isConnected), "the first alert was taken out").toBe(false);
      expect(await added(), "a new alert for the second failure").toBe(2);
    });
  }
});

test.describe("the tracker's date field takes a click anywhere in its box @size", () => {
  test("every strip of the Next step date field focuses it (the calendar button apart)", async ({ page }) => {
    test.skip(test.info().project.name === "touch", "a mouse field: on touch the field is the native one");
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "applications");
    const root = page.getByRole("article", { name: "Engineer 42" }).locator(".astryx-date-input");
    await root.scrollIntoViewIfNeeded();
    const { width, height, calendar, clear } = await root.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const c = el.querySelector("button[aria-label='Open calendar']")!.getBoundingClientRect();
      const x = el.querySelector(".astryx-input-clear-button")?.getBoundingClientRect();
      return { width: r.width, height: r.height, calendar: [c.left - r.left, c.right - r.left], clear: x ? [x.left - r.left, x.right - r.left] : [Infinity, Infinity] };
    });
    expect(height).toBeGreaterThanOrEqual(43.5);
    const dead: string[] = [];
    for (const y of [3, height / 2, height - 3]) {
      for (let x = 1; x < width - 1; x += 3) {
        if ((x >= calendar[0] && x <= calendar[1]) || (x >= clear[0] && x <= clear[1])) continue;
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press("Escape");
        const box = (await root.boundingBox())!;
        await page.mouse.click(box.x + x, box.y + y);
        if (!(await root.evaluate((el) => document.activeElement === el.querySelector("input")))) dead.push(`${Math.round(x)},${Math.round(y)}`);
      }
    }
    expect(dead, "points that did not focus the date input").toEqual([]);
  });
});

// Task 8 fix round 3: every colour on the five pages is a palette value, in both modes, with their popups open.
const PAGE_TITLES = {
  shortlist: "Shortlist", applications: "Applications", documents: "Documents",
  "looking-for": "What I'm looking for", companies: "Companies",
};

// A calendar can finish opening before the adjacent fields' focus rings settle.
// Poll only the popup and the controls gaining and losing focus, never the document.
function settled(target: Locator) {
  return expect.poll(() => target.evaluate((el) => {
    const root = el.matches("[role=combobox]") ? el.parentElement! : el.closest("[popover], dialog")!;
    return root.getAnimations({ subtree: true }).some((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
  }), "the popup and focus transitions finished").toBe(false);
}

/** The selectors each fixture holds (all visible at 1440), and what each opens. */
const POPUP_FIELDS: Record<(typeof PAGES)[number], { name: string; count: number; popup: "listbox" | "calendar" }[]> = {
  shortlist: [{ name: "Verdict", count: 1, popup: "listbox" }, { name: "Arrangement", count: 1, popup: "listbox" }],
  applications: [{ name: "Stage", count: 4, popup: "listbox" }, { name: "Why it closed", count: 1, popup: "listbox" }, { name: "Next step on", count: 4, popup: "calendar" }],
  documents: [],
  "looking-for": [],
  companies: [{ name: "Filter by industry", count: 1, popup: "listbox" }],
};
for (const [scheme, m] of [["light", 0], ["dark", 1]] as const) {
  test.describe(`palette sweep (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "rolefit-theme", value: scheme, url: baseURL! }]);
    });
    for (const p of PAGES) {
      test(`${p}: every colour painted at rest is a palette value and every text reads, with its menus open`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, p);
        const main = page.getByRole("main");
        const title = main.getByRole("heading", { level: 1, name: PAGE_TITLES[p], exact: true });
        await expect(title, `${p}: the requested workspace rendered`).toBeVisible();
        // An unrelated paused animation must never block a popup's reading.
        await title.evaluate((el) => el.animate([{ transform: "none" }, { transform: "none" }], 1000).pause());
        // Task 8 review follow-up: the reading sweep runs here too, so the pages' field values and placeholders are read.
        const reads = async (state: string, scope?: string) => {
          const reading = await unreadableText(page, scope);
          expect(reading.read, `${state}: text was assessed`).toBeGreaterThan(0);
          expect(reading.failures, `${state}: reading`).toEqual([]);
          expect(reading.unassessed, `${state}: text over a background-image`).toEqual([]);
        };
        expect(await offPaletteColours(page, m), "at rest").toEqual([]);
        await reads(`${p}: the workspace body`, "main, [role=main]");
        await reads("at rest");
        // Open every selector the page is expected to have, so its list is read too (Task 8 review follow-up F5: the
        // sweep ran on whatever comboboxes it found, so a selector that went missing or did not open swept a resting
        // page). Each is asserted present, opened, and its popup shown with a row in it before the sweep.
        const expected = POPUP_FIELDS[p];
        await expect(page.getByRole("combobox"), "every combobox on the page is one the sweep opens").toHaveCount(expected.reduce((n, f) => n + f.count, 0));
        let previous: Locator | undefined;
        for (const field of expected) {
          const boxes = page.getByRole("combobox", { name: field.name, exact: true });
          await expect(boxes, `${field.name}: on the page`).toHaveCount(field.count);
          for (let i = 0; i < field.count; i++) {
            const box = boxes.nth(i);
            await expect(box, `${field.name} ${i + 1}: shown`).toBeVisible();
            await box.scrollIntoViewIfNeeded();
            await box.click();
            await expect(box, `${field.name} ${i + 1}: open`).toHaveAttribute("aria-expanded", "true");
            const popup = field.popup === "listbox" ? page.getByRole("listbox").getByRole("option") : page.getByRole("dialog", { name: "Choose date" }).getByRole("gridcell");
            await expect(popup.first(), `${field.name} ${i + 1}: its ${field.popup} shows a row`).toBeVisible();
            await Promise.all([settled(popup.first()), settled(box), previous && settled(previous)]);
            previous = box;
            expect(await offPaletteColours(page, m), `with ${field.name} ${i + 1} open`).toEqual([]);
            await reads(`with ${field.name} ${i + 1} open`);
            await page.keyboard.press("Escape");
            await expect(box, `${field.name} ${i + 1}: closed again`).toHaveAttribute("aria-expanded", "false");
            await page.mouse.move(0, 0);
          }
        }
      });
    }
  });
}
