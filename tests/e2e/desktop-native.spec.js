import { expect, test } from "@playwright/test";
import { now, serve } from "./feed.js";
import { runtimeBatch } from "./runtime-feed.js";

test("the extra test report stays separate from browser and social claims, and a stale replay is withdrawn", async ({ page }) => {
  const feed = runtimeBatch();
  const run = feed.runtime_report;
  const report = {
    schema: 1, version: run.version, tag: run.tag_sha, browser: run.browser_sha, batchId: feed.batch_id,
    scan: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/1234567/attempts/1",
    run: "2001", attempt: "1", at: new Date(now).toISOString(),
    unavailable: ["swift"], rows: [{ pr: 10, merge: "a".repeat(40), candidates: 2, skipped: 1, issues: ["inconclusive"],
      observations: [{ kind: "junit", match: "file", count: 1, detail: "Mocked Android resources." }] }],
  };
  let reads = 0;
  await serve(page, feed);
  await page.route("**/contents/data/native-evidence.json?*", (route) => {
    reads++;
    return route.fulfill({ json: report });
  });
  const panel = page.locator(".native-evidence");
  await expect(panel).toBeVisible();
  expect(reads).toBe(0);
  await panel.getByText("Native tests and additional checks").click();
  await expect(panel.getByText("Isolated JUnit · 1 passed")).toBeVisible();
  await expect(panel.getByText(/1 skipped/)).toBeVisible();
  await expect(panel.getByText(/A browser check was inconclusive/)).toBeVisible();
  await expect(panel.getByText(/Checks unavailable for Swift/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Ready to share 5/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Untested 1/ })).toBeVisible();
  await panel.getByLabel("PR number or title").fill("999");
  await expect(panel.getByText("0 of 0 matching PRs")).toBeVisible();
  await panel.getByLabel("PR number or title").fill("#10");
  await panel.getByLabel("Evidence").selectOption("Test names found in the PR");
  await expect(panel.getByText("0 of 0 matching PRs")).toBeVisible();
  await panel.getByLabel("Evidence").selectOption("Upstream tests matched only by file");
  await expect(panel.getByText(/1 matched only by file/)).toBeVisible();
  await panel.getByLabel("Evidence").selectOption("Only source or related files");
  await expect(panel.getByText("1 of 1 matching PRs")).toBeVisible();
  await panel.getByLabel("Evidence").selectOption("Source checks only");
  await expect(panel.getByText("0 of 0 matching PRs")).toBeVisible();
  await panel.getByLabel("Evidence").selectOption("Named upstream tests");
  await expect(panel.getByText("Mocked Android resources.", { exact: false })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const reload = panel.getByRole("button", { name: "Reload additional checks" });
  const filter = panel.getByLabel("Evidence");
  const row = report.rows[0];
  row.observations = [{ kind: "source", count: 1, detail: "Release declarations." }];
  row.skipped = 0;
  row.issues = [];
  await reload.click();
  await filter.selectOption("Source only with native candidates");
  await expect(panel.getByText(/Release declarations/)).toBeVisible();
  row.candidates = 0;
  await reload.click();
  await filter.selectOption("Source only with native candidates");
  await expect(panel.getByText("0 of 0 matching PRs")).toBeVisible();
  row.candidates = 2;
  row.observations.push({ kind: "android", count: 1, detail: "Synthetic views." });
  await reload.click();
  await filter.selectOption("Additional component checks");
  await expect(panel.getByText("Android component · 1 passed")).toBeVisible();
  await expect(panel.getByText(/0 of 2 native candidates passed/)).toBeVisible();
  for (const value of ["Browser checks", "Named upstream tests", "Source checks only"]) {
    await filter.selectOption(value);
    await expect(panel.getByText("0 of 0 matching PRs")).toBeVisible();
  }
  await expect(page.getByRole("button", { name: /Ready to share 5/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Untested 1/ })).toBeVisible();
  report.rows[0].merge = "f".repeat(40);
  await panel.getByRole("button", { name: "Reload additional checks" }).click();
  await expect(panel.getByText(/No matching test report/)).toBeVisible();
  await expect(panel.getByText("Isolated JUnit · 1 passed")).toHaveCount(0);
  expect(reads).toBe(5);
});
