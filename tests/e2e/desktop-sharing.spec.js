import { expect, test } from "@playwright/test";
import { hour, now, serve } from "./feed.js";
import { runtimeBatch } from "./runtime-feed.js";

const button = (page, name) => page.getByRole("button", { name });
const select = (page, id) => page.getByRole("checkbox", { name: "Select PR " + id, exact: true });
const clipboard = (page) => page.evaluate(() => window.copies);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.copies = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => { window.copies.push(text); } },
    });
  });
});

test("X drafts use the visible selection only, while research retains hidden and untested PRs", async ({ page }) => {
  await serve(page, runtimeBatch());
  await button(page, /All activity/).click();
  for (const id of [10, 42532, 42849, 42698]) await select(page, id).click();
  await expect(button(page, "Copy X prompt for 2 visible checks")).toBeEnabled();
  await page.locator("#tracker-queue-search").fill("recap");
  await button(page, "Copy X prompt for 1 visible check").click();
  const [prompt] = await clipboard(page);
  expect(prompt).toContain("brave://flags/#brave-recap");
  expect(prompt).not.toMatch(/42532|42849|mobile settings toggle/);
  await button(page, "Copy review prompt").click();
  const [, research] = await clipboard(page);
  for (const id of [10, 42532, 42849, 42698]) expect(research).toContain("PR #" + id);
  await button(page, /^Untested 1/).click();
  await select(page, 10).focus();
  await expect(button(page, "Copy X prompt for 0 visible checks")).toBeDisabled();
  await page.keyboard.press("Shift+C");
  expect(await clipboard(page)).toHaveLength(2);
});

test("Ready to share groups conflicting PR titles and fails closed on refresh failure and expiry", async ({ page }) => {
  const snapshot = runtimeBatch();
  snapshot.prs.find((p) => p.pr_number === 42842).title = "Enable shared pinned tabs by default";
  snapshot.prs.find((p) => p.pr_number === 42889).title = "Turn off shared pinned tabs by default";
  const response = await serve(page, snapshot);
  await button(page, /Ready to share 5/).click();
  await expect(page.locator(".row")).toHaveCount(5);
  const pins = page.locator(".row").filter({ hasText: "Shared pinned tabs switch" });
  await expect(pins).toHaveCount(1);
  await expect(pins).toContainText("Setting off by default");
  await expect(pins).toContainText("Also #42842");
  await expect(pins).not.toContainText("Enable shared pinned tabs by default");
  await select(page, 42889).click();
  await page.keyboard.press("Shift+C");
  const [prompt] = await clipboard(page);
  expect(prompt).toContain("setting starts off");
  expect(prompt).not.toContain("Enable shared pinned tabs by default");
  response.current = null;
  await button(page, /^Refresh$/).click();
  await expect(page.getByText("Showing saved data.", { exact: false })).toBeVisible();
  await expect(button(page, "Copy X prompt for 0 visible checks")).toBeDisabled();
  response.current = snapshot;
  await button(page, /^Refresh$/).click();
  await expect(button(page, "Copy X prompt for 1 visible check")).toBeEnabled();
  await select(page, 42889).focus();
  await page.clock.setFixedTime(new Date(now + 36 * hour));
  await page.keyboard.press("Shift+C");
  await expect(button(page, "Copy X prompt for 0 visible checks")).toBeDisabled();
  expect(await clipboard(page)).toHaveLength(1);
});

test("clipboard fallback is withdrawn when a draft leaves the visible filter", async ({ page }) => {
  await serve(page, runtimeBatch());
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error("Denied"); };
    document.execCommand = () => false;
  });
  await button(page, /Ready to share/).click();
  await select(page, 42698).click();
  await button(page, "Copy X prompt for 1 visible check").click();
  const fallback = page.getByLabel("Manual copy text");
  await expect(fallback).toHaveValue(/brave-recap/);
  await page.locator("#tracker-queue-search").fill("Shields");
  await expect(fallback).toHaveCount(0);
});

test("a same-batch correction withdraws a selected draft and survives reopening the saved queue", async ({ page }) => {
  const feed = runtimeBatch();
  await serve(page, feed);
  await button(page, /Ready to share 5/).click();
  await select(page, 42532).click();
  await expect(button(page, "Copy X prompt for 1 visible check")).toBeEnabled();
  const pr = feed.prs.find((item) => item.pr_number === 42532);
  pr.runtime_observations = [{
    result: "not-observed", flag: "default", platform: "Linux", version: feed.runtime_report.version,
    source_url: pr.url + "#issuecomment-1", checked_at: feed.runtime_report.checked_at,
  }];
  await button(page, /^Refresh$/).click();
  await expect(button(page, /Ready to share 4/)).toBeVisible();
  await expect(select(page, 42532)).toHaveCount(0);
  await page.keyboard.press("Shift+C");
  expect(await clipboard(page)).toHaveLength(0);
  await page.reload();
  await button(page, /Ready to share 4/).click();
  await expect(select(page, 42532)).toHaveCount(0);
  pr.runtime_observations = [];
  await button(page, /^Refresh$/).click();
  await expect(button(page, /Ready to share 5/)).toBeVisible();
  await expect(select(page, 42532)).toBeVisible();
});
