import mockScan from "../fixtures/mock-scan.json" with { type: "json" };
import { normalizeSearchItem, normalizeClassification, pickKeyPaths, shortDate, isoDate } from "./tracker-core.js";
import { SCHEDULED_SCAN_STATE_VERSION } from "./scheduled-scan.js";

// Shared with scripts/run-scheduled-scan.mjs so browser and Node fixture scans
// stay identical.
export function buildMockScanResults(scan) {
  const searchItems = scan.search.items.map(normalizeSearchItem);

  return searchItems.map((item) => {
    const detail = scan.details[String(item.pr_number)] || {};
    const files = scan.files[String(item.pr_number)] || [];
    const classification = normalizeClassification(scan.classifications[String(item.pr_number)], {
      ...item,
      changed_files_count: detail.changed_files ?? 0,
      key_paths: pickKeyPaths(files),
    });

    return {
      ...item,
      merged_at: shortDate(detail.merged_at || item.merged_at_full),
      merged_at_full: isoDate(detail.merged_at || item.merged_at_full),
      changed_files_count: detail.changed_files ?? 0,
      observed_files_count: files.length,
      key_paths: pickKeyPaths(files),
      file_paths: files.map((file) => file.filename),
      files_truncated: false,
      file_evidence_complete: true,
      ...classification,
      classifier_source: "fixture",
    };
  });
}

export async function loadMockScanResults() {
  return buildMockScanResults(mockScan);
}

export async function loadMockScheduledScanArtifact() {
  const prs = await loadMockScanResults();
  // A recent timestamp keeps fixture demos from tripping the stale-artifact
  // warning, which is keyed off artifact age.
  const generatedAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const mergedSince = new Date(Date.now() - 7 * 24 * 3_600_000).toISOString();
  return {
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner: "brave",
    repo: "brave-core",
    generated_at: generatedAt,
    merged_since: mergedSince,
    incoming_count: prs.length,
    total_cached_records: prs.length,
    latest_scan: {
      scan_at: generatedAt,
      total_results: prs.length,
      new_pr_numbers: prs.map((pr) => pr.pr_number),
      updated_pr_numbers: [],
    },
    checkpoint_safe: true,
    checkpoint_advanced: true,
    checkpoint_blocked_reasons: [],
    pending_enrichment_pr_numbers: [],
    warnings: [],
    prs,
  };
}
