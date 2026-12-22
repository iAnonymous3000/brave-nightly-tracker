import { expect, test } from "@playwright/test";
import { serve } from "./feed.js";
import { generatedBatch, runtimeBatch } from "./runtime-feed.js";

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

test("availability checks, filters and PR details fit at enlarged text size", async ({ page }) => {
  await serve(page, runtimeBatch());
  const panel = page.getByRole("region", { name: "Feature availability" });
  const toggle = panel.getByRole("button", { name: "Check details" });
  await toggle.tap();
  await expect(panel.getByRole("link", { name: "View test run" })).toBeVisible();
  await expect(panel).toContainText("brave://flags/#brave-shared-pinned-tabs");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const targets = await panel.locator("a,button").evaluateAll((controls) => controls
    .filter((node) => node.offsetHeight < 44 || node.offsetWidth < 44)
    .map((node) => node.textContent));
  expect(targets).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await toggle.tap();
  const untested = panel.getByRole("button", { name: /^Untested/ });
  await untested.tap();
  await expect(page.locator(".row .runtime-result")).toHaveText("Runtime untested");
  await untested.tap();
  await page.getByRole("button", { name: "Details for PR 42842" }).tap();
  const detail = page.getByRole("region", { name: "Details for PR 42842" });
  await expect(detail).toContainText("brave://flags/#brave-shared-pinned-tabs");
  await expect(detail.getByRole("link", { name: "View browser test" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("generated tests remain usable on narrow screens", async ({ page }) => {
  await serve(page, generatedBatch());
  const panel = page.getByRole("region", { name: "Feature availability" });
  await panel.getByRole("button", { name: "Check details" }).tap();
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await panel.getByLabel("Platform").selectOption("Android");
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
