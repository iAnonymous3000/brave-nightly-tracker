import { expect, test } from "@playwright/test";
import { portablePlan } from "../../src/lib/portable.js";
import { upstreamTargets } from "../../src/lib/upstream.js";
import { batch, hour, now, serve } from "./feed.js";
import { generatedBatch, runtimeBatch } from "./runtime-feed.js";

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

const availability = (page) => page.getByRole("region", { name: "Feature availability" });
const badge = (page, number) => page.getByRole("group", { name: new RegExp(`^PR ${number}:`) }).locator(".runtime-result");

test("Linux checks expose their controls and match the correct PR badges", async ({ page }) => {
  await serve(page, runtimeBatch());
  const panel = availability(page);
  await expect(panel).toContainText("Linux desktop · v1.104.16 · fresh profile");
  const counts = panel.getByRole("group", { name: "Feature checks" });
  for (const text of ["By default 3", "Setting off 1", "Flag required 1", "Inconclusive 1"]) {
    await expect(counts).toContainText(text);
  }
  const toggle = button(panel, "Check details");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const run = "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/1234567/attempts/1";
  await expect(panel.getByRole("link", { name: "View test run" })).toHaveAttribute("href", run);
  const recap = panel.getByRole("listitem").filter({ hasText: "PR #42698" });
  await expect(recap.getByRole("link", { name: "PR #42698" })).toHaveAttribute("href", "https://github.com/brave/brave-core/pull/42698");
  for (const evidence of ["Default profile · absent", "Flag on · present", "Flag off · absent", "brave://flags/#brave-recap"]) {
    await expect(recap).toContainText(evidence);
  }
  await expect(panel).toContainText("Setting started off");
  await expect(panel).toContainText("Flag on · inconclusive");
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  await button(page, /All activity/).click();
  await expect(badge(page, 42557)).toHaveText("Available by default · Linux");
  await expect(badge(page, 42842)).toHaveText("Setting off by default · Linux");
  await expect(page.getByRole("group", { name: /^PR 42842:/ })).toContainText("PR #42889 later turned the setting off");
  await expect(badge(page, 42889)).toHaveText("Setting off by default · Linux");
  await expect(badge(page, 42698)).toHaveText("Flag required · Linux");
  await expect(badge(page, 42849)).toHaveText("Check inconclusive · Linux");
  await expect(badge(page, 12)).toHaveCount(0);
  await button(page, "Details for PR 42698").click();
  const detail = page.getByRole("region", { name: "Details for PR 42698" });
  await expect(detail).toContainText("brave://flags/#brave-recap");
  await expect(detail.getByRole("link", { name: "View browser test" })).toHaveAttribute("href", run);
});

test("code-only and untested filters separate PR metadata from browser results", async ({ page }) => {
  const snapshot = runtimeBatch();
  Object.assign(snapshot.prs.find((pr) => pr.pr_number === 10), {
    file_paths: ["browser/android/ui.cc", "android/ui/ToolbarTest.java"], changed_files_count: 2,
  });
  await serve(page, snapshot);
  const code = button(availability(page), /^Code only 1\b/);
  const untested = button(availability(page), /^Untested 1\b/);
  await page.locator("#tracker-queue-search").fill("recap");
  await code.click();
  await expect(button(page, /All activity/)).toHaveAttribute("aria-pressed", "true");
  await expect(code).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".row")).toHaveCount(1);
  await expect(badge(page, 11)).toHaveText("Code only");
  await button(page, "Details for PR 11").click();
  await expect(page.getByRole("region", { name: "Details for PR 11" })).toContainText("no-browser-changes");
  await untested.click();
  await expect(code).toHaveAttribute("aria-pressed", "false");
  await expect(untested).toHaveAttribute("aria-pressed", "true");
  const blockers = availability(page).getByRole("combobox", { name: "Verification blocker" });
  await expect(blockers).toContainText("Native test suite (1)");
  await blockers.selectOption("native");
  await expect(blockers).toHaveValue("native");
  await expect(page.locator(".row")).toHaveCount(1);
  await expect(badge(page, 10)).toHaveText("Runtime untested");
  await button(page, "Details for PR 10").click();
  const detail = page.getByRole("region", { name: "Details for PR 10" });
  await expect(detail).toContainText("Next check");
  await expect(detail).toContainText("Suggested from PR metadata");
  await expect(detail).toContainText("execution unverified");
  await expect(detail).toContainText("android/ui/ToolbarTest.java");
  await untested.click();
  await expect(untested).toHaveAttribute("aria-pressed", "false");
  await expect(blockers).toHaveCount(0);
  await expect(page.locator(".row")).toHaveCount(snapshot.row_count);
  await code.click();
  await button(page, /In Nightly source/).click();
  await expect(code).toHaveAttribute("aria-pressed", "false");
  await expect(badge(page, 42698)).toHaveText("Flag required · Linux");
});

function upstreamBatch() {
  const snapshot = runtimeBatch();
  const leo = snapshot.prs.find((pr) => pr.pr_number === 10);
  const hook = "components/ai_chat/resources/page/hooks/useIsDocumentVisible";
  Object.assign(leo, {
    title: "Track Leo document visibility", file_paths: [hook + ".ts", hook + ".test.ts"], changed_files_count: 2,
  });
  const sha = "7".repeat(40);
  Object.assign(snapshot.prs.find((pr) => pr.pr_number === 14), {
    file_paths: ["browser/ui/toolbar.cc", "browser/ui/toolbar_browsertest.cc"], changed_files_count: 2,
    merge_commit_sha: sha, build_evidence: { ...leo.build_evidence, merge_sha: sha },
  });
  const { batch_id, version, tag_sha, browser_sha, run_id, attempt, checked_at } = snapshot.runtime_report;
  const receipt = { schema: 1, batch_id, version, tag_sha, browser_sha, run_id, attempt, checked_at };
  snapshot.portable_report = {
    ...receipt, results: portablePlan(snapshot.prs).map((spec) => ({ ...spec, passed: spec.total, status: "passed" })),
  };
  snapshot.upstream_report = {
    ...receipt,
    results: upstreamTargets(snapshot.prs).map(({ pr_number: pr, merge_commit_sha: merge }) => {
      const result = { pr, merge, head: null, jobs: {}, paths: 0, compared: 0, matched: 0, added: 0, examples: [] };
      if (pr === 10) return {
        ...result, head: "8".repeat(40), jobs: { linux: "success" }, paths: 1, compared: 1,
        matched: 1, added: 1, examples: ["reacts to a visibility change"],
      };
      if (pr === 14) return {
        ...result, head: "9".repeat(40), jobs: { win64: "failed", mac: "success" }, paths: 1, compared: 1,
        matched: 1, added: 1, examples: ["ToolbarTest.ButtonLayout"],
      };
      return result;
    }),
  };
  return snapshot;
}

test("upstream component passes, build results and browser verification stay distinct", async ({ page }) => {
  await serve(page, upstreamBatch());
  const panel = availability(page);
  const run = "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/1234567/attempts/1";
  await expect(panel).toContainText("4 of 4 component tests passed");
  await expect(panel).toContainText("2 PRs with matching test files · 2 with build results");
  await expect(panel.getByRole("link", { name: "Run details" })).toHaveAttribute("href", run);
  await button(panel, /^Component tested 1 PR$/).click();
  await expect(page.locator(".row")).toHaveCount(1);
  await expect(badge(page, 10)).toHaveText("Component tests passed");
  await expect(page.getByRole("link", { name: "View component test run" })).toHaveCount(0);
  await button(page, "Details for PR 10").click();
  const detail = page.getByRole("region", { name: "Details for PR 10" });
  await expect(detail).toContainText("User-facing behavior remains unverified");
  await expect(detail).toContainText("Leo document visibility · 4/4 passed");
  await expect(detail.getByRole("link", { name: "useIsDocumentVisible.test.ts" })).toHaveAttribute("href",
    "https://github.com/brave/brave-core/blob/" + "b".repeat(40) + "/components/ai_chat/resources/page/hooks/useIsDocumentVisible.test.ts");
  await expect(detail).toContainText("reacts to a visibility change");
  await expect(detail).toContainText("Linux x64 · success");
  await expect(detail.getByRole("link", { name: "View component test run" })).toHaveAttribute("href", run);
  await expect(detail.getByRole("link", { name: "View browser test" })).toHaveCount(0);

  await button(panel, /^Untested 1 PR$/).click();
  await expect(page.locator(".row")).toHaveCount(1);
  await expect(badge(page, 14)).toHaveText("Runtime untested");
  await button(page, "Details for PR 14").click();
  const builds = page.getByRole("region", { name: "Details for PR 14" });
  await expect(builds).toContainText("ToolbarTest.ButtonLayout");
  await expect(builds).toContainText(/1 of 1 changed test files? match(?:es)? the Nightly source byte for byte/);
  await expect(builds).toContainText("Windows x64 · failed");
  await expect(builds).toContainText("macOS arm64 · success");
  await expect(builds).toContainText("cannot prove that a specific test ran");
  await expect(builds.getByRole("link", { name: /PR builds/ }))
    .toHaveAttribute("href", "https://github.com/brave/brave-core/commit/" + "9".repeat(40) + "/checks");
  await expect(builds.getByRole("link", { name: /View (component test run|browser test)/ })).toHaveCount(0);
  await button(panel, /^Verified 6 PRs$/).click();
  await expect(page.locator(".row")).toHaveCount(6);
  await expect(badge(page, 10)).toHaveCount(0);
  await expect(badge(page, 14)).toHaveCount(0);
});

test("an unrelated run and a different attempt cannot supply upstream evidence", async ({ page }) => {
  const snapshot = upstreamBatch();
  snapshot.upstream_report.run_id = "7654321";
  snapshot.portable_report.attempt = "2";
  await serve(page, snapshot);
  const panel = availability(page);
  await button(panel, /^Untested 2 PRs$/).click();
  await expect(panel).not.toContainText("Upstream evidence");
  await expect(badge(page, 10)).toHaveText("Runtime untested");
  await button(page, "Details for PR 10").click();
  await expect(page.getByRole("link", { name: /View component test run|PR builds/ })).toHaveCount(0);
  await button(panel, /^Verified 6 PRs$/).click();
  await expect(badge(page, 42698)).toHaveText("Flag required · Linux");
});

test("saved upstream evidence survives reload and expires during a feed outage", async ({ page }) => {
  const response = await serve(page, upstreamBatch());
  const panel = availability(page);
  await expect(panel).toContainText("4 of 4 component tests passed");
  response.current = null;
  await page.reload();
  await expect(feed(page)).toContainText("Showing saved data");
  await expect(panel).toContainText("4 of 4 component tests passed");
  await expect(panel).toContainText("2 with build results");
  await button(panel, /^Component tested 1 PR$/).click();
  await expect(badge(page, 10)).toHaveText("Component tests passed");
  await page.clock.setFixedTime(new Date(now + 37 * hour));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(panel).not.toContainText("Upstream evidence");
  await expect(button(panel, /^Component tested 0 PRs$/)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".row")).toHaveCount(0);
  await button(panel, /^Untested 9 PRs$/).click();
  await expect(button(panel, /^Component tested/)).toHaveCount(0);
  await expect(badge(page, 10)).toHaveText("Runtime untested");
  await button(page, "Details for PR 10").click();
  await expect(page.getByRole("region", { name: "Details for PR 10" })).toContainText("execution unverified");
  await expect(page.getByRole("link", { name: /View component test run|PR builds/ })).toHaveCount(0);
});

test("an expired saved report loses its verdicts even if a refresh fails", async ({ page }) => {
  const response = await serve(page, runtimeBatch());
  await button(availability(page), "Check details").click();
  await button(page, /All activity/).click();
  await expect(badge(page, 42698)).toHaveText("Flag required · Linux");
  response.current = null;
  await page.clock.setFixedTime(new Date(now + 37 * hour));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(availability(page)).toContainText("Linux test report unavailable");
  await expect(availability(page).getByRole("link", { name: "View test run" })).toHaveCount(0);
  await expect(badge(page, 42698)).toHaveText("Runtime untested");
  await expect(badge(page, 11)).toHaveText("Code only");
  await expect.poll(() => response.reads).toBe(2);
  await page.reload();
  await expect(availability(page)).toContainText("Linux test report unavailable");
  await expect(badge(page, 42698)).toHaveText("Runtime untested");
});

test("a fresh source snapshot without browser tests makes no availability claims", async ({ page }) => {
  const snapshot = runtimeBatch();
  delete snapshot.runtime_report;
  await serve(page, snapshot);
  await expect(availability(page)).toContainText("Linux test report unavailable");
  await expect(button(availability(page), "Check details")).toHaveCount(0);
  await button(availability(page), /^Untested 8\b/).click();
  await expect(page.locator(".row")).toHaveCount(8);
  await expect(badge(page, 42698)).toHaveText("Runtime untested");
  await expect(badge(page, 42842)).toHaveText("Runtime untested");
});

test("generated checks filter by result and platform, and verified PRs keep the right evidence", async ({ page }) => {
  await serve(page, generatedBatch());
  const panel = availability(page);
  await button(panel, "Check details").click();
  await expect(panel).toContainText("2 generated from merged PRs");
  await panel.getByLabel("Platform").selectOption("Android");
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel.getByRole("listitem")).toContainText("App icon picker");
  await panel.getByLabel("Platform").selectOption("Linux");
  await panel.getByLabel("Result").selectOption("setup");
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel.getByRole("listitem")).toContainText("Bring your bookmarks");
  await button(panel, "Check details").click();
  await button(panel, /^Limited evidence 1/).click();
  await expect(page.locator(".row")).toHaveCount(1);
  await expect(badge(page, 42849)).toContainText("Check inconclusive");
  await button(panel, /^Verified 8/).click();
  await expect(page.locator(".row")).toHaveCount(8);
  await expect(badge(page, 10)).toHaveText("Available by default · Android");
  await expect(badge(page, 14)).toHaveText("Setup required · Linux");
  await expect(badge(page, 42849)).toHaveCount(0);
  await button(page, "Details for PR 10").click();
  await expect(page.getByRole("region", { name: "Details for PR 10" })).toContainText("Android 15 emulator");
  await page.reload();
  await expect(availability(page)).toContainText("Linux and Android");
});
