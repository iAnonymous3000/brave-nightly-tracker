import { expect, test } from "@playwright/test";
import { serve } from "./feed.js";

test("touch review keeps coverage and build evidence readable without scrolling sideways", async ({ page }) => {
  await serve(page);
  await expect(page.locator(".feed-summary__range")).toContainText("Dec 22, 21:00 UTC");
  await page.getByRole("button", { name: /In Nightly source/ }).tap();
  await expect(page.locator(".row .change__status")).toBeVisible();
  await expect(page.locator(".row .change__status")).toContainText("v1.104.16");
  await page.getByRole("button", { name: "Details for PR 10" }).tap();
  await expect(page.getByRole("link", { name: "Build manifest" })).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const outside = await page.evaluate(() => [
    ...document.querySelectorAll(".feed-summary, .view-list button, .row, .change__status, .change__analysis"),
  ].filter((node) => node.getBoundingClientRect().right > innerWidth + 1).map((node) => node.className));
  expect(outside).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
