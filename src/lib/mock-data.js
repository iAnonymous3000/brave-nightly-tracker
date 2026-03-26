import mockScan from "../fixtures/mock-scan.json";
import { normalizeSearchItem, normalizeClassification, pickKeyPaths, shortDate, isoDate } from "./tracker-core.js";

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
