import { expect, type Page } from "@playwright/test";

export const LIVE_DOCUMENT_PATH = "/ui-gallery/agent?state=agent-page-live-document";

/** Use the host's real history request and open the older of the fixture's two revisions. */
export async function openRevisionPreview(page: Page) {
  await page.getByRole("radio", { name: "History", exact: true }).click();
  const previews = page.getByRole("button", { name: "Preview", exact: true });
  await expect(previews).toHaveCount(2);
  await previews.nth(1).click();
  const preview = page.getByRole("region", { name: "Platform résumé, version 1 preview" });
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("Migrated three build pipelines");
  expect(await preview.evaluate((el) => el.scrollHeight > el.clientHeight), "the earlier revision overflows").toBe(true);
  return preview;
}
