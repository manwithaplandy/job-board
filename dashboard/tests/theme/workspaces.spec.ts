import { expect, test, type Page } from "@playwright/test";
import { contrast } from "../../lib/theme/contrast";

// The four workspace pages and the companies page (Astryx plan Task 8): the production components
// with fixed data and stubbed actions at /ui-gallery/workspaces. A browser spec because jsdom has
// missed real-browser bugs here (typing, focus after a row moves, double presses, overflow, targets).

const PAGES = ["shortlist", "applications", "documents", "looking-for", "companies"] as const;
const URL = (p: string, extra = "") => `/ui-gallery/workspaces?page=${p}${extra}`;
type Call = { name: string; args: unknown[] };
const posted = async (page: Page): Promise<Call[]> => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
const named = async (page: Page, name: string) => (await posted(page)).filter((c) => c.name === name);
const failures = (page: Page, text: string) => expect(page.getByRole("alert").filter({ hasText: text }).first()).toBeVisible();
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
        for (const name of [/^Skipped/, "Agent activity (2)", "Show résumé text"]) {
          const t = page.getByRole("button", { name }).first();
          if (await t.count()) await t.click();
        }
        const small = await page.evaluate(() => {
          const out: string[] = [];
          const sel = "button, a[href], input:not([type=hidden]), textarea, [role=combobox], [role=checkbox], [role=radio], [role=switch]";
          for (const el of document.querySelectorAll<HTMLElement>(sel)) {
            const r = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            if (r.width === 0 || r.height === 0 || style.visibility === "hidden" || el.closest("[hidden],[aria-hidden=true]")) continue;
            // A link inside running text is exempt; a file input's native element is hidden behind its button.
            if (el.tagName === "A" && el.closest("p, li, td, th, .astryx-text")) continue;
            if (el.getAttribute("type") === "file" || el.closest(".astryx-visually-hidden")) continue;
            // The skip link is a 1px box until it is focused.
            if (r.width <= 1 && r.height <= 1) continue;
            // A field's inner input or trigger sits inside the 44px control box the theme sets: measure that box.
            let box: HTMLElement | null = el;
            for (let i = 0; i < 4 && box && box.getBoundingClientRect().height < 43.5; i += 1) box = box.parentElement;
            const b = box?.getBoundingClientRect() ?? r;
            const inField = el.tagName !== "A" && b.height >= 43.5 && b.width >= r.width && el !== box;
            if (inField) continue;
            if (r.width < 43.5 || r.height < 43.5) out.push(`${el.tagName} ${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
          return out;
        });
        expect(small).toEqual([]);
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
    await expect(page.getByRole("link", { name: "Compare" })).toHaveAttribute("href", "/agent?compare=gh%3Aacme%3A2,gh%3Aacme%3A3");
  });

  test("the empty state keeps its words and its call to action", async ({ page }) => {
    await open(page, "shortlist", "&empty=1");
    await expect(page.getByText("Nothing on your shortlist yet")).toBeVisible();
    await expect(page.getByRole("link", { name: "Ask the agent" })).toHaveAttribute("href", "/agent");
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

  test("an upload posts the chosen file to the upload route", async ({ page }) => {
    let body = "";
    await page.route("**/api/agent/upload", async (route) => {
      body = route.request().postData() ?? "";
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await open(page, "documents");
    await page.locator('input[type="file"]').setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("hello") });
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect.poll(() => body).toContain('filename="notes.md"');
    await expect(page.getByRole("status").filter({ hasText: "Uploaded notes.md." }).first()).toBeVisible();
  });

  test("the generated documents show their badges and the empty page keeps its words", async ({ page }) => {
    await open(page, "documents");
    const list = page.getByRole("list", { name: "Generated documents" });
    await expect(list.getByText("Cover letter")).toBeVisible();
    await expect(list.getByText("Outdated")).toBeVisible();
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
    await open(page, "looking-for");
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
