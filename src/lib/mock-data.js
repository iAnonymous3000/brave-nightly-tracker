import mockScan from "../fixtures/mock-scan.json";
import { normalizeSearchItem, normalizeClassification, pickKeyPaths, shortDate, isoDate } from "./tracker-core.js";
import { SCHEDULED_SCAN_STATE_VERSION } from "./scheduled-scan.js";

export async function loadMockScanResults() {
  const searchItems = mockScan.search.items.map(normalizeSearchItem);

  return searchItems.map((item) => {
    const detail = mockScan.details[String(item.pr_number)] || {};
    const files = mockScan.files[String(item.pr_number)] || [];
    const classification = normalizeClassification(mockScan.classifications[String(item.pr_number)], {
      ...item,
      changed_files_count: detail.changed_files ?? 0,
      key_paths: pickKeyPaths(files),
    });

    return {
      ...item,
      merged_at: shortDate(detail.merged_at || item.merged_at_full),
      merged_at_full: isoDate(detail.merged_at || item.merged_at_full),
      changed_files_count: detail.changed_files ?? 0,
      key_paths: pickKeyPaths(files),
      file_paths: files.map((file) => file.filename),
      ...classification,
      classifier_source: "fixture",
    };
  });
}

export async function loadMockScheduledScanArtifact() {
  const prs = await loadMockScanResults();
  return {
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner: "brave",
    repo: "brave-core",
    generated_at: "2026-03-27T16:00:00.000Z",
    merged_since: "2026-03-20T00:00:00.000Z",
    incoming_count: prs.length,
    total_cached_records: prs.length,
    latest_scan: {
      scan_at: "2026-03-27T16:00:00.000Z",
      total_results: prs.length,
      new_pr_numbers: prs.map((pr) => pr.pr_number),
      updated_pr_numbers: [],
    },
    checkpoint_safe: true,
    checkpoint_advanced: true,
    checkpoint_blocked_reasons: [],
    warnings: [],
    prs,
  };
}
