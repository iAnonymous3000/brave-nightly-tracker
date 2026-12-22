import { expect, test } from "./offline-tracker.js";

test("sample scans cannot overwrite the live queue or its triage", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("brave-nightly-v3:cache", JSON.stringify([
      { pr_number: 1001, title: "Live queue item", category: "UI/UX", impact: "high", confidence: 0.9,
        merged_at_full: "2026-09-04T07:00:00Z", labels: [], file_paths: [], key_paths: [] },
    ]));
    localStorage.setItem("brave-nightly-v3:starred", "[1001]");
    localStorage.setItem("brave-nightly-v3:reviewed", JSON.stringify({ "1001": "2026-09-04T08:00:00Z" }));
  });
  await page.goto("/");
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
  // Legacy values stay intact. The next reload must read the changed
  // IndexedDB value, even though the original localStorage star remains.
  const star = page.getByRole("button", { name: "Star PR 1001" });
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("brave-nightly-queue");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction("queue").objectStore("queue").get("live:annotations");
        request.onsuccess = () => resolve(request.result?.starred);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  })).toEqual([]);
  await page.reload();
  await expect(page.getByRole("link", { name: "Live queue item" })).toBeVisible();
  await expect(star).toHaveAttribute("aria-pressed", "false");
  const persisted = await page.evaluate(() => ({
    ids: JSON.parse(localStorage.getItem("brave-nightly-v3:cache")).map((record) => record.pr_number),
    starred: JSON.parse(localStorage.getItem("brave-nightly-v3:starred")),
    reviewed: JSON.parse(localStorage.getItem("brave-nightly-v3:reviewed")),
  }));
  expect(persisted).toEqual({ ids: [1001], starred: [1001], reviewed: { "1001": "2026-09-04T08:00:00Z" } });
});

test("review backup exports only choices and restores a star in the live queue", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("brave-nightly-v3:cache", JSON.stringify([
      { pr_number: 42, title: "Unpublished description", category: "UI/UX", impact: "high" },
    ]));
    localStorage.setItem("brave-nightly-v3:starred", "[42]");
  });
  await page.goto("/");
  const star = page.getByRole("button", { name: "Star PR 42" });
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const close = page.getByRole("button", { name: "Close settings" });
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await settings.click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export reviews" }).click();
  const file = await (await download).path();
  const { readFile } = await import("node:fs/promises");
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
    repo: "brave/brave-core", version: 1, mode: "live", starred: [42],
    seen: [], reviewed: {}, overrides: {},
  });
  await close.click();
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await settings.click();
  await page.getByLabel("Review backup file").setInputFiles(file);
  await expect(page.getByText("Merged review choices for 1 PR.")).toBeVisible();
  await close.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
});
