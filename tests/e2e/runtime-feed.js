import { PROBES } from "../../src/lib/availability.js";
import { batch, hour, now } from "./feed.js";

// Synthetic browser observations. Keep the real PR-to-merge bindings so the
// same fixture exercises both import validation and per-row attribution.
export function runtimeBatch() {
  const feed = batch();
  const template = feed.prs.find((pr) => pr.pr_number === 10);
  const proof = {
    ...template.build_evidence, release_platforms: ["Linux"],
    published_at: new Date(now - 120 * hour).toISOString(),
  };
  template.build_evidence = proof;
  const codeOnly = feed.prs.find((pr) => pr.pr_number === 11);
  codeOnly.merge_commit_sha = "d".repeat(40);
  codeOnly.build_evidence = { ...proof, merge_sha: codeOnly.merge_commit_sha };

  for (const spec of PROBES) {
    for (const [number, sha] of Object.entries(spec.merges)) {
      feed.prs.push({
        ...template, pr_number: Number(number), title: spec.title, summary: spec.description,
        file_paths: ["browser/ui/desktop.cc"], key_paths: ["browser/ui/desktop.cc"],
        url: "https://github.com/brave/brave-core/pull/" + number,
        merge_commit_sha: sha, build_evidence: { ...proof, merge_sha: sha },
      });
    }
  }
  const ids = feed.prs.map((pr) => pr.pr_number);
  return {
    ...feed, row_count: ids.length, incoming_count: ids.length, total_cached_records: ids.length,
    latest_scan: { ...feed.latest_scan, total_results: ids.length, new_pr_numbers: ids },
    source_run: { incoming_count: ids.length, new_count: ids.length, updated_count: 0, changed_pr_numbers: ids },
    runtime_report: {
      schema: 1, batch_id: feed.batch_id, version: proof.version, tag_sha: proof.tag_sha,
      browser_sha: proof.browser_sha, platform: "Linux", arch: "x64", profile: "fresh-en-US",
      sha256: "e".repeat(64), attempt: "1", run_id: "1234567", checked_at: new Date(now - hour / 2).toISOString(),
      results: PROBES.map(({ id, flagId, setting }) => ({
        id, flag_id: flagId ?? null, enabled: setting ? false : null,
        baseline: id.startsWith("recap-") ? "absent" : "present",
        positive: id === "recap-layout" ? "inconclusive" : flagId ? "present" : null,
        negative: flagId ? "absent" : null,
      })),
    },
  };
}
