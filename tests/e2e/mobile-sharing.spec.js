import { expect, test } from "@playwright/test";
import { serve } from "./feed.js";
import { runtimeBatch } from "./runtime-feed.js";

test("a narrow screen shows the observation, condition and X action without overflow", async ({ page }) => {
  await serve(page, runtimeBatch());
  await page.getByRole("button", { name: /Ready to share/ }).tap();
  await page.locator("#tracker-queue-search").fill("brave-recap");
  const row = page.locator(".row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("brave://flags/#brave-recap");
  expect(await row.locator(".row__summary").evaluate((node) => node.clientHeight >= node.scrollHeight)).toBe(true);
  await page.getByRole("checkbox", { name: "Select PR 42698" }).tap();
  const action = page.getByRole("button", { name: "Copy X prompt for 1 visible check" });
  await expect(action).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
