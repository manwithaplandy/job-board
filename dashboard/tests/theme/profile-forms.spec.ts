import { expect, test, type Locator, type Page } from "@playwright/test";

// The production profile settings forms, rendered by /ui-gallery/profile-forms with fixed data
// and a stubbed save action that writes what it received into the page (Astryx plan Task 5).
// A browser spec because the bug it guards (the first edit to a field thrown away by the
// form's dirty tracking) does not show in jsdom. For each form and each kind of field: the
// first edit is kept, Save posts it, and the first edit after a save and after Cancel is kept too.

const URL = (form: string) => `/ui-gallery/profile-forms?form=${form}`;

type Posted = Record<string, string[]>;
const posted = async (page: Page): Promise<Posted[]> => JSON.parse((await page.getByTestId("posted").textContent()) ?? "[]");
const save = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const enabled = async (page: Page, name: string) => (await save(page, name).getAttribute("aria-disabled")) !== "true";
const field = (page: Page, label: RegExp | string) => page.getByRole("textbox", { name: label }).first();

/**
 * Typing with the keyboard, which the browser sends as trusted events. A trusted event runs a
 * microtask checkpoint between its listeners, which `fill` (untrusted) does not: that is the
 * ordering the form's dirty tracking once lost the first edit to.
 */
async function typeInto(page: Page, target: Locator, value: string) {
  await target.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(value);
}

/**
 * One kind of field: how to make an edit, what the field shows, and what the save posts.
 * `edit(n)` makes the n-th distinct edit (so two edits in a row never match each other).
 */
interface Field {
  name: string;
  edit: (page: Page, n: number) => Promise<void>;
  shown: (page: Page, n: number) => Promise<void>;
  postedAs: (entry: Posted, n: number) => void;
}

const text = (name: string, label: RegExp | string, key: string): Field => ({
  name,
  edit: async (page, n) => typeInto(page, field(page, label), `edit ${n}`),
  shown: async (page, n) => { await expect(field(page, label)).toHaveValue(`edit ${n}`); },
  postedAs: (entry, n) => expect(entry[key]).toEqual([`edit ${n}`]),
});

async function choose(page: Page, combobox: string, option: string) {
  await page.getByRole("combobox", { name: combobox }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

// Each edit is a different value from the one before it, and never the field's starting value.
type Pair = Record<1 | 2, readonly [label: string, value: string]>;
const WORK: Pair = { 1: ["No", "no"], 2: ["Not specified", ""] };
const CITY: Record<1 | 2, string> = { 1: "Paris", 2: "Berlin" };
const INDUSTRY: Pair = { 1: ["Software & Internet", "software_internet"], 2: ["Commerce & Consumer", "commerce_consumer"] };
const EFFORT: Pair = { 1: ["High", "high"], 2: ["Medium", "medium"] };
const MODEL: Pair = { 1: ["DeepSeek V4 Flash", "deepseek/deepseek-v4-flash"], 2: ["GPT-5.5", "openai/gpt-5.5"] };
const at = <T,>(table: Record<1 | 2, T>, n: number) => table[n as 1 | 2];

const FORMS: { form: string; submit: string; fields: Field[] }[] = [
  {
    form: "details", submit: "Save details",
    fields: [
      text("text: full name", /^Full name/, "full_name"),
      {
        name: "select: authorized to work",
        edit: async (page, n) => choose(page, "Authorized to work?", at(WORK, n)[0]),
        shown: async (page, n) => expect(page.getByRole("combobox", { name: "Authorized to work?" })).toContainText(at(WORK, n)[0]),
        postedAs: (entry, n) => expect(entry.work_authorized).toEqual([at(WORK, n)[1]]),
      },
    ],
  },
  { form: "personalization", submit: "Save writing preferences", fields: [text("textarea: résumé preferences", "Résumé writing preferences", "resume_generation_instructions")] },
  {
    form: "job", submit: "Save preferences",
    fields: [
      text("textarea: company guidance", /^Companies and industries/, "company_instructions"),
      {
        name: "picker: locations",
        edit: async (page, n) => { await page.getByRole("combobox", { name: /Locations to include/ }).click(); await page.getByRole("option", { name: new RegExp(at(CITY, n)) }).click(); },
        shown: async (page, n) => expect(page.getByRole("button", { name: `Remove ${at(CITY, n)}` })).toBeVisible(),
        postedAs: (entry, n) => expect(JSON.parse(entry.preferred_locations[0])).toContain(at(CITY, n)),
      },
    ],
  },
  {
    form: "filters", submit: "Save company filters",
    fields: [
      text("text: countries", "Countries to exclude", "exclude_countries"),
      {
        name: "checkbox: industry",
        edit: async (page, n) => { await page.getByLabel(at(INDUSTRY, n)[0]).check(); },
        shown: async (page, n) => expect(page.getByLabel(at(INDUSTRY, n)[0])).toBeChecked(),
        postedAs: (entry, n) => expect(entry.exclude_industries).toContain(at(INDUSTRY, n)[1]),
      },
    ],
  },
  {
    form: "advanced", submit: "Save AI settings",
    fields: [
      {
        name: "select: résumé reasoning effort",
        edit: async (page, n) => choose(page, "Résumé reasoning effort", at(EFFORT, n)[0]),
        shown: async (page, n) => expect(page.getByRole("combobox", { name: "Résumé reasoning effort" })).toContainText(at(EFFORT, n)[0]),
        postedAs: (entry, n) => expect(entry.reasoning_effort_resume).toEqual([at(EFFORT, n)[1]]),
      },
      {
        name: "picker: company review model",
        edit: async (page, n) => {
          // With a model chosen the field shows it as a button that reopens the list; empty, the input is clicked.
          const chosen = page.getByRole("button", { name: /^Company review model/ });
          if (await chosen.count()) {
            // Reopened on a chosen model, the list is filtered by that model's name: replace the query.
            await chosen.click();
            await page.keyboard.press("ControlOrMeta+A");
            await page.keyboard.type(at(MODEL, n)[0]);
          } else await page.getByRole("combobox", { name: "Company review model" }).click();
          await page.getByRole("option", { name: at(MODEL, n)[0], exact: false }).click();
        },
        shown: async (page, n) => expect(page.getByRole("button", { name: new RegExp(at(MODEL, n)[1].replace("/", "\\/").replace(".", "\\.")) })).toBeVisible(),
        postedAs: (entry, n) => expect(entry.model_company).toEqual([at(MODEL, n)[1]]),
      },
    ],
  },
];

for (const { form, submit, fields } of FORMS) {
  for (const f of fields) {
    test.describe(`${form}: ${f.name}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.goto(URL(form), { waitUntil: "networkidle" });
      });

      test("the first edit after page load is kept, enables Save, and is what Save posts", async ({ page }) => {
        expect(await enabled(page, submit)).toBe(false);
        await f.edit(page, 1);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await f.shown(page, 1);
        await save(page, submit).click();
        await expect(page.getByText("Changes saved")).toBeVisible();
        const all = await posted(page);
        expect(all).toHaveLength(1);
        f.postedAs(all[0], 1);
      });

      test("the first edit after a save is kept too, and posts", async ({ page }) => {
        await f.edit(page, 1);
        await save(page, submit).click();
        await expect(page.getByText("Changes saved")).toBeVisible();
        await expect.poll(() => enabled(page, submit)).toBe(false);
        await f.edit(page, 2);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await f.shown(page, 2);
        await save(page, submit).click();
        await expect.poll(async () => (await posted(page)).length).toBe(2);
        f.postedAs((await posted(page))[1], 2);
      });

      test("after Cancel the next first edit is kept", async ({ page }) => {
        await f.edit(page, 1);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect.poll(() => enabled(page, submit)).toBe(false);
        await f.edit(page, 2);
        await expect.poll(() => enabled(page, submit)).toBe(true);
        await f.shown(page, 2);
        await save(page, submit).click();
        await expect.poll(async () => (await posted(page)).length).toBe(1);
        f.postedAs((await posted(page))[0], 2);
      });
    });
  }
}

test.describe("the save bar while a save is in flight", () => {
  test("Save keeps its width and Cancel its place, and a double click on Save does not reach Cancel", async ({ page }) => {
    await page.goto(`${URL("details")}&slow=1`, { waitUntil: "networkidle" });
    await typeInto(page, field(page, /^Full name/), "Grace Hopper");
    const saveButton = save(page, "Save details");
    const cancelButton = page.getByRole("button", { name: "Cancel", exact: true });
    await expect.poll(() => enabled(page, "Save details")).toBe(true);
    const before = { save: (await saveButton.boundingBox())!, cancel: (await cancelButton.boundingBox())! };

    // Two clicks at the same point, as a double click does, with the save in flight between them.
    const x = before.save.x + before.save.width / 2;
    const y = before.save.y + before.save.height / 2;
    await page.mouse.click(x, y);
    await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible();
    const during = { save: (await page.getByRole("button", { name: "Saving…" }).boundingBox())!, cancel: (await cancelButton.boundingBox())! };
    await page.mouse.click(x, y);

    expect(during.save.width).toBeCloseTo(before.save.width, 0);
    expect(during.save.x).toBeCloseTo(before.save.x, 0);
    expect(during.cancel.x).toBeCloseTo(before.cancel.x, 0);
    await expect(page.getByText("Changes saved")).toBeVisible();
    // After the save the bar still has not moved, the second click did not cancel, and one save was made.
    const after = { save: (await saveButton.boundingBox())!, cancel: (await cancelButton.boundingBox())! };
    expect(after.save.x).toBeCloseTo(before.save.x, 0);
    expect(after.cancel.x).toBeCloseTo(before.cancel.x, 0);
    await expect(field(page, /^Full name/)).toHaveValue("Grace Hopper");
    expect(await posted(page)).toHaveLength(1);
  });
});

test.describe("the profile overview's readiness line", () => {
  const direction = (page: Page) => page.getByRole("status", { name: "Profile readiness" }).evaluate((el) => getComputedStyle(el).flexDirection);

  test("is a row above 720px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(URL("hub"), { waitUntil: "networkidle" });
    expect(await direction(page)).toBe("row");
  });

  test("stacks into a column at 720px and below", async ({ page }) => {
    for (const width of [720, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(URL("hub"), { waitUntil: "networkidle" });
      expect(await direction(page), `${width}px`).toBe("column");
    }
  });
});
