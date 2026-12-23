import { expect, test } from "@playwright/test";
import { hour, now, serve } from "./feed.js";
import { runtimeBatch } from "./runtime-feed.js";
import { updateHistory } from "../../scripts/verification-history.mjs";
import { platformPlan } from "../../src/lib/platform-report.js";
import { assertionBinding } from "../../src/lib/test-plan.js";

test("compares fresh scans and hides evidence from a different batch on reload", async ({ page }) => {
  const feed = runtimeBatch();
  for (const row of feed.prs) if (row.build_evidence) {
    row.build_evidence.release_platforms = ["Linux", "Windows", "macOS"];
  }
  const raw = feed.runtime_report;
  raw.results.find((check) => check.id === "recap-layout").positive = "present";
  const previous = structuredClone(feed);
  previous.runtime_report.run_id = "1234";
  previous.runtime_report.checked_at = new Date(now - 0.8 * hour).toISOString();
  previous.runtime_report.results.find((r) => r.id === "recap-menu").baseline = "present";
  const { history } = updateHistory(feed, previous, undefined, new Date(now));
  const mac = {
    schema: 1, version: raw.version, platform: "macOS", arch: "arm64", batch_id: feed.batch_id,
    tag_sha: raw.tag_sha, browser_sha: raw.browser_sha, sha256: "f".repeat(64), run_id: "789", attempt: "1",
    checked_at: raw.checked_at, chromium_version: "160.0.8195.60",
    results: platformPlan("macOS").map((spec) => ({
      ...raw.results.find((r) => r.id === spec.id), locale: spec.locale, binding: assertionBinding(spec),
    })),
  };
  await serve(page, feed);
  await page.route("**/contents/data/verification-history.json?*", (route) => route.fulfill({ json: history }));
  await page.route("**/contents/data/platforms/*.json?*", (route) => route.fulfill({ json: mac }));
  const panel = page.locator(".verification-history");
  await panel.getByText("Verification history and other platforms").click();
  await expect(panel.getByText("Available by default → Flag required")).toBeVisible();
  await expect(panel.getByText("macOS · arm64")).toBeVisible();
  await expect(panel.getByText("No matching report for this scan.")).toHaveCount(1);
  await panel.getByText("Recent runs (2)").click();
  await expect(panel.locator("ol a")).toHaveCount(2);
  await panel.getByLabel("Compare a check across builds").selectOption("Linux/recap-menu");
  await expect(panel.locator("ol li").first()).toContainText("Flag required");
  await expect(panel.locator("ol li").last()).toContainText("Available by default");
  history.scans.at(-1).runId = "424242";
  mac.batch_id = "other";
  await panel.getByRole("button", { name: "Reload reports" }).click();
  await expect(panel.getByText("Matching history is unavailable for this scan.")).toBeVisible();
  await expect(panel.getByText("No matching report for this scan.")).toHaveCount(2);
});
