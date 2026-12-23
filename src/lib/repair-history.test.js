import { buildClassificationInputHash } from "./tracker-core.js";
import { collectNightlyObservations, needsHistoricalFiles, readFilePage, repairRecord } from "./repair-history.js";

const early = "2026-12-03T00:00:00.000Z";
const late = "2026-12-05T00:00:00.000Z";
const row = {
  pr_number: 123,
  title: "Improve wallet settings",
  labels: [],
  classifier_source: "heuristic",
  classification_input_hash: "legacy",
  url: "https://github.com/brave/brave-core/pull/123",
  milestone: "1.103.x - Beta",
  merged_at_full: "2026-12-02T00:00:01.000Z",
  first_seen_at: "2026-12-02T22:00:00.000Z",
  last_scanned_at: late,
  changed_files_count: 0,
};

function delta(at) {
  return {
    schema_version: 1, owner: "brave", repo: "brave-core", generated_at: at,
    checkpoint_blocked_reasons: [],
    checkpoint_safe: true, checkpoint_advanced: true,
    latest_scan: { scan_at: at, new_pr_numbers: [], updated_pr_numbers: [123] },
    prs: [{ ...row, milestone: "1.103.x - Nightly", last_scanned_at: at }],
  };
}

function page(paths, count = paths.length, next = false) {
  return {
    number: 123, state: "MERGED", url: row.url,
    mergedAt: "2026-12-02T00:00:00Z",
    mergeCommit: { oid: "a".repeat(40) }, baseRefName: "master", changedFiles: count,
    files: {
      totalCount: count, pageInfo: { hasNextPage: next, endCursor: next ? "next" : null },
      nodes: paths.map((path) => ({ path, additions: 2, deletions: 0 })),
    },
  };
}

test("promotions retain the earliest directly observed Nightly evidence without changing the scan dates", () => {
  const found = new Map();
  for (const at of [late, early, late]) collectNightlyObservations(found, delta(at), new Set([123]));
  const old = { ...row, classifier_source: "manual", changed_files_count: 3, nightly_intent_observed_at: late, nightly_intent_milestone: "Nightly" };
  const repaired = repairRecord(old, found.get(123));
  expect(repaired).toEqual({ ...old, nightly_intent_observed_at: early, nightly_intent_milestone: "1.103.x - Nightly" });
  expect(repairRecord(repaired, { at: late, milestone: "Nightly" })).toBe(repaired);
});

test.each([
  (d) => { d.owner = "other"; },
  (d) => { d.checkpoint_blocked_reasons.push("failed"); },
  (d) => { d.prs.push(d.prs[0]); },
  (d) => { d.checkpoint_safe = false; },
  (d) => { d.checkpoint_advanced = false; },
  (d) => { d.latest_scan.updated_pr_numbers = []; },
  (d) => { d.prs[0].last_scanned_at = late; },
  (d) => { d.prs[0].milestone = "1.103.x - Beta"; },
  (d) => { d.prs[0].url += "4"; },
  (d) => { d.prs[0].merged_at_full = late; },
])("excludes unsubstantiated intent from invalid or mismatched deltas (%#)", (mutate) => {
  const d = delta(early);
  mutate(d);
  const found = new Map();
  collectNightlyObservations(found, d, new Set([123]));
  expect(found.size).toBe(0);
});

test("rebuilds classification and canonical merge details from fully verified pages", () => {
  const first = readFilePage(null, page(["a.cc"], 2, true), 123);
  const pr = readFilePage(first, page(["components/wallet/settings.cc"], 2), 123);
  const result = repairRecord(row, null, pr);
  expect(result).toMatchObject({
    pr_number: 123, merged_at_full: "2026-12-02T00:00:00.000Z", merged_at_from_search: false,
    merge_commit_sha: "a".repeat(40), base_branch: "master",
    changed_files_count: 2, observed_files_count: 2, file_evidence_complete: true, files_truncated: false,
    file_paths: ["a.cc", "components/wallet/settings.cc"], first_seen_at: row.first_seen_at,
    last_scanned_at: row.last_scanned_at, milestone: row.milestone,
  });
  expect(result.classification_input_hash).toBe(buildClassificationInputHash(result));
  expect(repairRecord(result)).toBe(result);
  expect(row.changed_files_count).toBe(0);
});

test("does not target a previously verified zero or an unknown count", () => {
  expect(needsHistoricalFiles({ ...row, file_evidence_complete: true })).toBe(false);
  expect(needsHistoricalFiles({ ...row, changed_files_count: null })).toBe(false);
  expect(needsHistoricalFiles(row)).toBe(true);
});

test("keeps the 3,000-file API cap distinct from the reported total and observed sample", () => {
  const pr = page(Array.from({ length: 100 }, (_, i) => "file" + i), 3000, true);
  pr.changedFiles = 6487;
  const result = repairRecord(row, null, pr);
  expect(result).toMatchObject({
    changed_files_count: null, files_truncated: true, file_evidence_complete: false,
    observed_files_count: 100, reported_files_count: 6487,
  });
  expect(result.file_paths).toHaveLength(100);
  expect(result.key_paths.length).toBeLessThanOrEqual(8);
});

test("historical repairs retain late tests without publishing thousands of generated paths", () => {
  const names = Array.from({ length: 1100 }, (_, i) => "locale/" + i + ".xtb");
  const tests = ["ui/PanelTest.kt", "browser/toolbar_interactive_ui_tests.cc"];
  const result = repairRecord(row, null, page([...names, ...tests]));
  expect(result.file_paths).toEqual([...names.slice(0, 40), ...tests]);
  expect(result.changed_files_count).toBe(1102);
});

test("refuses partial, duplicate, or changed pages and another PR's evidence", () => {
  const first = page(["file-a"], 2, true);
  expect(() => repairRecord(row, null, first)).toThrow();
  expect(() => readFilePage(first, page(["file-a"], 2), 123)).toThrow();
  expect(() => readFilePage(first, { ...page(["file-b"], 2), baseRefName: "beta" }, 123)).toThrow();
  expect(() => readFilePage(null, page(["file-a"], 2), 123)).toThrow();
  expect(() => readFilePage(null, page(["file-a"]), 321)).toThrow();
  expect(() => readFilePage(null, { ...page(["file-a"]), changedFiles: 3 }, 123)).toThrow();
});
