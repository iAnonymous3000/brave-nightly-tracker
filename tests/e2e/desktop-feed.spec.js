import { expect, test } from "@playwright/test";
import { batch, hour, now, serve } from "./feed.js";

const button = (page, name) => page.getByRole("button", { name });
const feed = (page) => page.locator(".feed-summary[data-source='scheduled']");
async function storedScan(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const opening = indexedDB.open("brave-nightly-queue");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    try {
      const request = db.transaction("queue").objectStore("queue").get("live:scan");
      return await new Promise((resolve, reject) => {
        request.onsuccess = () => {
          const { records, revision, pending, scanHistory } = request.result;
          resolve({ ids: records.map((pr) => pr.pr_number).sort(), revision, pending, runs: scanHistory.length });
        };
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

test("open, skip daily runs, refocus, inspect four views and reload without duplicate receipts", async ({ page }) => {
  const response = await serve(page, batch(30));
  await expect(feed(page)).toContainText("3 PRs in range");
  await button(page, "Star PR 10").click();
  await button(page, "Settings").focus();
  await page.keyboard.press("Shift+R");
  await expect(button(page, /^Unread/)).toContainText("2");
  response.current = batch();
  await page.clock.setFixedTime(new Date(now + hour));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(feed(page)).toContainText("5 PRs in range");
  await expect(feed(page)).toContainText("2 added");
  await expect(page.locator(".row")).toHaveCount(3);
  await expect(page.locator(".row").filter({ hasText: "1 related" })).toHaveCount(1);
  await button(page, /In Nightly source/).click();
  await expect(page.locator(".row")).toHaveCount(1);
  await expect(page.locator(".row")).toContainText("v1.104.16");
  await button(page, /Needs review/).click();
  await expect(page.locator(".row").filter({ hasText: "Fix incorrect icon" })).toHaveCount(1);
  await button(page, /All activity/).click();
  await expect(page.locator(".row")).toHaveCount(5);
  await expect(button(page, "Star PR 10")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(feed(page)).toContainText("5 PRs in range");
  await expect(button(page, /^Refresh$/)).toBeEnabled();
  expect(await storedScan(page)).toEqual({ ids: [10, 11, 12, 13, 14], revision: 2, pending: [12], runs: 2 });
  expect(response.reads).toBe(3);
});

test("missing, stale and malformed snapshots preserve the last good queue", async ({ page }) => {
  const response = await serve(page);
  await expect(feed(page)).toContainText("5 PRs in range");
  const original = await storedScan(page);
  const bad = batch();
  bad.prs[0].title = "";
  for (const value of [null, batch(50), bad]) {
    response.current = value;
    await button(page, /^Refresh$/).click();
    await expect(feed(page)).toContainText("Showing saved data");
    await expect(button(page, /^Refresh$/)).toBeEnabled();
    expect(await storedScan(page)).toEqual(original);
  }
});

test("failed atomic write stays visible and explicit retry saves exactly once", async ({ page }) => {
  const response = await serve(page, batch(30));
  await expect(feed(page)).toContainText("3 PRs in range");
  const old = await storedScan(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === "live:scan") {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Storage full", "QuotaExceededError");
      }
      return put.call(this, value, key);
    };
  });
  response.current = batch();
  await button(page, /^Refresh$/).click();
  await expect(page.getByRole("alert")).toContainText("wasn’t saved");
  await expect(feed(page)).toContainText("3 PRs in range");
  expect(await storedScan(page)).toEqual(old);
  await button(page, /^Retry snapshot$/).click();
  await expect(feed(page)).toContainText("5 PRs in range");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await storedScan(page)).toMatchObject({ revision: 2, runs: 2 });
});

test("two open reviewers retain independent stars across a reload", async ({ page, context }) => {
  await serve(page);
  await expect(feed(page)).toBeVisible();
  const second = await context.newPage();
  await serve(second);
  await expect(feed(second)).toBeVisible();
  await Promise.all([button(page, "Star PR 10").click(), button(second, "Star PR 12").click()]);
  await expect(button(page, "Star PR 12")).toHaveAttribute("aria-pressed", "true");
  await expect(button(second, "Star PR 10")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(button(page, /^Starred/)).toContainText("2");
});

test("public snapshot still loads when the GitHub API quota is empty", async ({ page }) => {
  const feedUrl = "https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/queue-snapshot.json";
  await page.clock.setFixedTime(new Date(now));
  await page.route("https://api.github.com/**", (route) => route.fulfill({
    status: 403, headers: {
      "x-ratelimit-limit": "60", "x-ratelimit-remaining": "0",
      "access-control-expose-headers": "x-ratelimit-limit,x-ratelimit-remaining",
    }, json: { message: "API rate limit exceeded" },
  }));
  await page.route(feedUrl, (route) => {
    expect(route.request().headers().authorization).toBeUndefined();
    return route.fulfill({ json: batch() });
  });
  await page.goto("/");
  await expect(feed(page)).toContainText("5 PRs in range");
  await expect(page.locator(".row")).toHaveCount(3);
});
