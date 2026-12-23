// A plan is a source-level selection. Only a matched binary can supply a result.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { groupChanges, hasRevert } from "../../src/lib/editorial.js";
import { snapshotRelease } from "../../src/lib/nightly-release.js";
import { scheduledArtifactImportBlockers } from "../../src/lib/scheduled-scan.js";
import { readUpstreamReport, sameScanReport } from "../../src/lib/upstream.js";
import { allTestPaths } from "../../src/lib/test-scope.js";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function requireValid(value, message) {
  if (!value) throw new Error(message);
}

// Narrow source families, independent of PR numbers or feature titles.
// Keep service integration, accounts, payments and OS operations out.
const surfaces = [
  /^browser\/ui\/(?:peek|sidebar|tabs|views\/tabs)\//,
  /^browser\/(?:workspaces\/workspace_service|favicon\/brave_favicon_utils|profiles\/custom_profile_image\/profile_image|ui\/views\/profiles\/custom_profile_image)_/,
  /^browser\/(?:ai_chat\/(?:pdf|text_file)_extractor|ui\/webui\/ai_chat\/leo_workspace_page_handler)_/,
  /^components\/(?:sidebar\/browser\/sidebar_service|brave_news\/browser\/feed_generation_info|brave_wayback_machine\/brave_wayback_machine_utils)_/,
  /^components\/ntp_background_images\/browser\/sponsored_content\/site\/sponsored_sites_provider_/,
  /^browser\/brave_ads\/tabs\/language_detection_/,
  /^components\/brave_ads\/core\/internal\/(?:common\/url\/url_util|tabs\/tab_(?:manager|util)|catalog\/catalog_url_request_json_reader)_/,
  /^components\/brave_ads\/core\/internal\/creatives\/conversions\/order\/(?:resource\/)?order_extraction_patterns_/,
  /^components\/brave_ads\/content\/(?:renderer\/order_(?:extractor|id_extractor|value_extractor)|browser\/order_patterns_mojom_util)_/,
];

function inScope(path, name) {
  if (!/_(?:unit|browser|renderer_)?test(?:_linux)?\.cc$/.test(path)
    || /(?:^|[/_])(?:android|ios|win|mac|chromeos)(?:[/_.]|$)/i.test(path)) return false;
  if (!surfaces.some((pattern) => pattern.test(path))) return false;
  return !/(?:PRE_|DISABLED_|MAYBE_|MANUAL_|FLAKY_|FAILS_|wallet|password|credential|authentication|token|payment|creditcard|sign.?in|vpn|proxy|live.?server|external.?service)/i.test(name + "/" + path);
}

function binding(source, file, test, basis) {
  if (!source?.comparable || source.tagBlob !== file.release_blob
    || !/^[0-9a-f]{40}$/.test(source.mergeBlob) || /^0+$/.test(source.mergeBlob)) return false;
  const same = source.mergeBlob === source.tagBlob;
  if (source.unchanged !== same) return false;
  return basis === "added"
    ? same && source.hasDiff === true && Array.isArray(source.declarations) && source.declarations.includes(test.name)
    : basis === "retained-name" && !same && Array.isArray(source.retainedNames) && source.retainedNames.includes(test.name);
}

export function buildPlan(queueBytes, upstreamBytes, prNumber) {
  const q = JSON.parse(queueBytes);
  const { native_plan: plan, results, ...meta } = JSON.parse(upstreamBytes);
  // A full rebuild can take longer than the live feed's age limit. Verify
  // the archived scan as of its own check and keep the dates in the receipt.
  const checked = new Date(meta.checked_at);
  requireValid(q.snapshot_kind === "rolling" && checked.getTime() <= Date.now()
    && Date.parse(q.runtime_report?.checked_at) <= Date.now()
    && !scheduledArtifactImportBlockers(q, { now: checked }).length, "Invalid rolling snapshot");
  const release = snapshotRelease(q);
  const report = readUpstreamReport(sameScanReport(q.upstream_report, q.runtime_report), q, checked);
  requireValid(report && isDeepStrictEqual(q.upstream_report, {
    ...meta, results: results.map(({ files: _files, ...summary }) => summary),
  }), "Upstream audit does not match queue");
  const { version, tag_sha, browser_sha, batch_id, run_id, attempt } = meta;
  const identity = { version, tag_sha, browser_sha, batch_id, run_id, attempt };
  requireValid(plan?.schema === 1 && plan.status === "not_run" && plan.repository === "brave/brave-core"
    && Object.entries(identity).every(([k, v]) => plan[k] === v && q.runtime_report[k] === v)
    && version === release.version && tag_sha === release.tag_sha && browser_sha === release.browser_sha
    && Number.isInteger(plan.tests) && plan.tests >= 0 && plan.tests <= 5000, "Native plan identity mismatch");

  const rows = new Map(q.prs.map((pr) => [pr.pr_number, pr]));
  const audits = new Map(results.map((entry) => [entry.pr, entry]));
  const reverted = new Set(groupChanges(q.prs).filter(hasRevert)
    .flatMap((group) => [group, ...group.related_prs].map((pr) => pr.pr_number)));
  const keys = new Set(), merges = new Set(), paths = new Set();
  const cases = [];
  let gtests = 0;
  for (const file of plan.files) {
    const path = file.path;
    const expected = /\.(cc|mm)$/.test(path) ? "gtest" : /\.(java|kt)$/.test(path) ? "junit" : "xctest";
    requireValid(file.framework === expected && !paths.has(path) && allTestPaths({ file_paths: [path] }).length === 1
      && /^[a-f0-9]{40}$/.test(file.release_blob) && !/^0+$/.test(file.release_blob)
      && Array.isArray(file.candidates) && file.candidates.length, "Invalid native source");
    paths.add(path);
    for (const test of file.candidates) {
      const { name, matches } = test;
      const key = path + ":" + name;
      requireValid(!keys.has(key) && Array.isArray(matches) && matches.length, "Duplicate or empty candidate");
      keys.add(key);
      const google = file.framework === "gtest";
      if (google) {
        requireValid(/\.(cc|mm)$/.test(path) && typeof name === "string" && name.length <= 110
          && /^[a-zA-Z_]\w*\.[a-zA-Z_]\w*$/.test(name), "Invalid exact GoogleTest name");
        gtests++;
      }
      const links = [];
      for (const { pr, merge_sha, basis } of matches) {
        const row = rows.get(pr), audit = audits.get(pr);
        requireValid(row && audit && audit.merge === merge_sha && row.merge_commit_sha === merge_sha
          && !reverted.has(pr) && ["added", "retained-name", "changed-file", "same-stem"].includes(basis),
        "Unknown or reverted merge");
        merges.add(pr);
        if (!google || basis === "changed-file" || basis === "same-stem") continue;
        const sources = audit.files.filter((source) => source.filename === path);
        requireValid(row.file_paths.includes(path) && sources.length === 1 && binding(sources[0], file, test, basis),
          "Named candidate missing from matching release audit");
        if ((!prNumber || prNumber === pr) && row.build_evidence.release_platforms?.includes("Linux")) {
          links.push({ pr, merge_sha, basis });
        }
      }
      if (links.length && inScope(path, name)) cases.push({ name, path, release_blob: file.release_blob, matches: links });
    }
  }
  requireValid(keys.size === plan.tests && merges.size === plan.merges, "Inconsistent native totals");
  requireValid(!prNumber || cases.length, "No eligible cases for this PR");
  const scope = {
    ...identity, queue_sha256: sha256(queueBytes), upstream_sha256: sha256(upstreamBytes),
    manifest_sha256: sha256(JSON.stringify(cases)),
  };
  return {
    schema: 1, scope: "linux-x64-source-tests", mode: "plan", ...scope,
    checked_at: meta.checked_at, scan: report.runUrl, selected_pr: prNumber ?? null,
    native_candidates: keys.size, gtest_candidates: gtests, eligible: cases.length,
    merges: new Set(cases.flatMap((c) => c.matches.map((m) => m.pr))).size,
    executed: 0, cases,
  };
}
