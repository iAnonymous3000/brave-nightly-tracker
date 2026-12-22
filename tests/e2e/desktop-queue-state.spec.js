import { expect, test } from "@playwright/test";

test("sample scans cannot overwrite the live queue or its triage", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("brave-nightly-v3:cache", JSON.stringify([
      { pr_number: 1001, title: "Live queue item", category: "UI/UX", impact: "high", confidence: 0.9,
        merged_at_full: "2026-09-04T07:00:00Z", labels: [], file_paths: [], key_paths: [] },
    ]));
    localStorage.setItem("brave-nightly-v3:starred", "[1001]");
    localStorage.setItem("brave-nightly-v3:reviewed", JSON.stringify({ "1001": "2026-09-04T08:00:00Z" }));
  });
  await page.reload();
  await expect(page.getByRole("link", { name: "Live queue item" })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("switch", { name: "Sample data" }).click();
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(page.getByRole("link", { name: "Live queue item" })).toHaveCount(0);
  await page.getByRole("main").getByRole("button", { name: "Run sample scan" }).click();
  await expect(page.locator(".row")).toHaveCount(3);
  await page.getByRole("button", { name: "Select visible", exact: true }).click();
  await page.locator("#tracker-queue-search").fill("wallet");
  await expect(page.locator(".selectionbar__hidden")).toContainText("2 hidden");
  await page.screenshot({ path: testInfo.outputPath("desktop-hidden-selection.png"), fullPage: true });
  await page.getByRole("button", { name: "Return to live queue" }).click();
  await expect(page.getByRole("link", { name: "Live queue item" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Star PR 1001" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("link", { name: "Live queue item" })).toBeVisible();
  const persisted = await page.evaluate(() => ({
    ids: JSON.parse(localStorage.getItem("brave-nightly-v3:cache")).map((record) => record.pr_number),
    starred: JSON.parse(localStorage.getItem("brave-nightly-v3:starred")),
    reviewed: JSON.parse(localStorage.getItem("brave-nightly-v3:reviewed")),
  }));
  expect(persisted).toEqual({ ids: [1001], starred: [1001], reviewed: { "1001": "2026-09-04T08:00:00Z" } });
});
