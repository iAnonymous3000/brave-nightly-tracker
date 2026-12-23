import { buildNextScheduledScanState, buildQueueSnapshot } from "../../src/lib/scheduled-scan.js";

export const now = Date.parse("2026-12-22T22:00:00Z");
export const hour = 3_600_000;
const ago = (hours) => new Date(now - hours * hour).toISOString();

function row(number, title, age) {
  return {
    pr_number: number, title, author: "reviewer", summary: title, milestone: "1.104.x - Nightly",
    merged_at_full: ago(age), updated_at: ago(age), labels: [], file_paths: ["browser/android/ui.cc"],
    key_paths: ["browser/android/ui.cc"], file_evidence_complete: true, changed_files_count: 1,
    category: "UI/UX", impact: "medium", is_feature: false, confidence: 0.5,
    url: "https://github.com/brave/brave-core/pull/" + number,
  };
}

export function batch(age = 1) {
  const scanAt = ago(age);
  const rows = [
    {
      ...row(10, "Add mobile settings toggle", 180), impact: "high", is_feature: true,
      merge_commit_sha: "a".repeat(40),
      build_evidence: {
        status: "included", version: "v1.104.16", merge_sha: "a".repeat(40), tag_sha: "b".repeat(40),
        browser_sha: "c".repeat(40), checked_at: scanAt, published_at: ago(182),
        release_url: "https://github.com/brave/brave-browser/releases/tag/v1.104.16",
      },
    },
    { ...row(11, "Internal update", 126), milestone: "Beta", impact: "noise", labels: ["no-browser-changes"] },
    { ...row(12, "Fix incorrect icon", 38), file_evidence_complete: false, changed_files_count: null, file_paths: [], key_paths: [] },
    { ...row(13, "Uplift settings", 18), milestone: "Release", body_excerpt: "Uplift of #10" },
    row(14, "Adjust toolbar layout", 5),
  ].filter((pr) => pr.merged_at_full <= scanAt);
  const nextHistory = [{
    id: scanAt, scanned_at: scanAt, total_results: rows.length,
    new_pr_numbers: rows.map((pr) => pr.pr_number), updated_pr_numbers: [],
  }];
  return buildQueueSnapshot(buildNextScheduledScanState({
    mergedSince: ago(240), scanAt, result: {
      incomingCount: rows.length, checkpointSafe: true, mergedRecords: rows, nextHistory,
      pendingEnrichmentPrNumbers: rows.length >= 3 ? [12] : [],
    },
  }), { now: new Date(now) });
}

export async function serve(page, initial = batch()) {
  const response = { current: initial, reads: 0 };
  await page.clock.setFixedTime(new Date(now));
  await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
  await page.route("https://api.github.com/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/rate_limit") return route.fulfill({ json: { resources: {} } });
    if (!path.endsWith("/contents/data/queue-snapshot.json")) return route.abort();
    response.reads++;
    return response.current === null
      ? route.fulfill({ status: 404, json: { message: "Not found" } })
      : route.fulfill({ json: response.current });
  });
  await page.goto("/");
  return response;
}
