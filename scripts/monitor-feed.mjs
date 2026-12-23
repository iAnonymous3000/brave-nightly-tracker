import { readUpstreamReport, sameScanReport } from "../src/lib/upstream.js";
import { readPortableReport } from "../src/lib/portable.js";
import { isDeepStrictEqual } from "node:util";
import { readVerificationHistory } from "../src/lib/verification-history.js";
import { buildTestPlan, caseIdentity, runtimeCases } from "../src/lib/test-plan.js";
import { readRuntimeReport } from "../src/lib/availability.js";
import { snapshotRelease } from "../src/lib/nightly-release.js";
import { verifiedBuildEvidence } from "../src/lib/editorial.js";
import { fetchMergedSearchResults, fetchRepoJsonFile } from "../src/lib/github-client.js";
import {
  buildQueueSnapshot, pendingEnrichmentSince, scheduledArtifactImportBlockers, SCHEDULED_RESCAN_OVERLAP_HOURS,
} from "../src/lib/scheduled-scan.js";
import { isTimestampString } from "../src/lib/pr-evidence.js";
import { hasNightlyIntent } from "../src/lib/tracker-core.js";

const HOUR = 3_600_000;
const RETRY_LIMIT = 48 * HOUR;
const EVIDENCE_GRACE = 72 * HOUR;
const MIN_ELIGIBLE = 5;

export function upstreamHealth(snapshot, now) {
  if (![2, 3].includes(snapshot?.runtime_report?.schema) && !snapshot?.upstream_report && !snapshot?.portable_report) return null;
  const forRun = (raw) => sameScanReport(raw, snapshot.runtime_report);
  const source = readUpstreamReport(forRun(snapshot.upstream_report), snapshot, now);
  const components = readPortableReport(forRun(snapshot.portable_report), snapshot, now);
  if (!source || !components) {
    return { status: "invalid", reason: "Missing, expired or mismatched upstream reports." };
  }
  const suites = [...new Map(components.results.map((item) => [item.suite, item])).values()];
  const failures = suites.filter((item) => item.status !== "passed").map((item) => item.suite);
  const paths = source.results.filter((item) => item.paths > 0).length;
  const data = source.results.flatMap((item) => item.dataChecks ?? []);
  const unavailable = data.filter((item) => item.status !== "passed").length;
  const partial = unavailable > 0 || !source.builds || (paths > 0 && !source.matched);
  return {
    status: failures.length || partial ? "incomplete" : "passed",
    builds: source.builds, test_files_changed: paths, matching_files_prs: source.matched,
    ...(data.length ? { data_checks: data.length, unavailable } : {}),
    suites: suites.length, tests_passed: suites.reduce((n, s) => n + s.passed, 0), failures,
  };
}

function runtimeHealth(snapshot, latest, now) {
  const raw = snapshot?.runtime_report;
  if (raw == null) return { status: "missing" };
  const checkedAt = isTimestampString(raw.checked_at) ? raw.checked_at : null;
  // The report cannot attest to its own release. First check all PR proofs
  // agree on a Linux release, including a common check time and an inclusion.
  let release;
  try {
    release = snapshotRelease(snapshot);
  } catch {
    return { status: "invalid", checked_at: checkedAt, reason: "No single verified Linux release." };
  }
  const proof = { ...release, checked_at: latest?.checked_at };
  if (raw.schema === 1 && buildTestPlan(snapshot.prs).length) {
    return { status: "invalid", checked_at: checkedAt, reason: "Missing generated tests." };
  }
  const report = readRuntimeReport(raw, proof, snapshot.batch_id, now, snapshot.prs);
  if (!report) {
    // Let the shared reader define expiry. A report that would have validated
    // at its own check time has since aged out. Future timestamps are invalid.
    const expired = checkedAt && Date.parse(checkedAt) < now.getTime()
      && readRuntimeReport(raw, proof, snapshot.batch_id, new Date(checkedAt), snapshot.prs);
    return { status: expired ? "expired" : "invalid", checked_at: checkedAt };
  }
  const inconclusive = report.checks.filter((check) => check.status === "inconclusive").map((check) => check.id);
  return {
    status: inconclusive.length ? "inconclusive" : "passed",
    version: report.version, checked_at: report.checkedAt, platform: report.platform,
    run_url: report.runUrl, sha256: report.sha256, generated: report.generatedCount, android: report.android,
    checks: Object.fromEntries(report.checks.map((check) => [check.id, check.status])),
    inconclusive,
  };
}

// Retain useful diagnostics even if one public file is absent or corrupt.
// Unknown counts stay null instead of looking like an empty, healthy queue.
function summarizeFeed({ state, delta, snapshot }, now) {
  const rows = Array.isArray(snapshot?.prs) ? snapshot.prs : null;
  const reported = [delta, snapshot].find((artifact) => artifact?.checkpoint_safe === true
    && artifact?.checkpoint_advanced === true && isTimestampString(artifact.generated_at));
  const checkpoint = state?.last_successful_scan_at ?? reported?.generated_at;
  const pending = Array.isArray(state?.pending_enrichment_pr_numbers) ? state.pending_enrichment_pr_numbers : null;
  const clocks = pending && pendingEnrichmentSince(state);
  const times = pending?.map((id) => clocks?.[id]).filter(isTimestampString)
    .sort((a, b) => Date.parse(a) - Date.parse(b)) ?? [];
  const oldest = times[0] ?? null;
  const proofs = (rows ?? []).map(verifiedBuildEvidence).filter(Boolean);
  const latest = proofs.reduce((best, proof) => !best || Date.parse(proof.checked_at) > Date.parse(best.checked_at)
    ? proof : best, null);
  const eligible = (rows ?? []).filter((pr) => hasNightlyIntent(pr)
    && isTimestampString(pr?.merged_at_full) && Date.parse(pr.merged_at_full) <= now.getTime() - EVIDENCE_GRACE);
  const verified = eligible.filter((pr) => {
    const age = now.getTime() - Date.parse(verifiedBuildEvidence(pr)?.checked_at);
    return age >= 0 && age <= EVIDENCE_GRACE;
  });
  return {
    schema_version: snapshot?.schema_version ?? state?.schema_version ?? null,
    checkpoint: isTimestampString(checkpoint) ? checkpoint : null,
    incoming: state?.last_run?.incoming_count ?? null, warnings: state?.last_run?.warnings?.length ?? null,
    expected: snapshot?.row_count ?? null, queue: rows?.length ?? null,
    distinct: rows ? new Set(rows.map((row) => row?.pr_number).filter(Number.isSafeInteger)).size : null,
    pending: pending?.length ?? null, oldest_pending_at: oldest,
    oldest_pending_hours: oldest ? (now.getTime() - Date.parse(oldest)) / HOUR : null,
    stuck: times.length === pending?.length ? times.filter((at) => now.getTime() - Date.parse(at) > RETRY_LIMIT).length : null,
    no_evidence: rows ? rows.length - proofs.length : null,
    eligible: rows ? eligible.length : null, verified: rows ? verified.length : null,
    runtime: runtimeHealth(snapshot, latest, now),
    upstream_tests: upstreamHealth(snapshot, now),
    proof: latest && {
      version: latest.version, release_url: latest.release_url, tag_sha: latest.tag_sha,
      browser_sha: latest.browser_sha, checked_at: latest.checked_at, published_at: latest.published_at,
    },
  };
}

export function checkFeed({ state, delta, snapshot }, now = new Date()) {
  for (const [label, artifact] of [["Daily scan", delta], ["Public queue", snapshot]]) {
    const blockers = scheduledArtifactImportBlockers(artifact, { now });
    if (blockers.length) throw new Error(`${label} failed validation. ${blockers.join(" ")}`);
  }

  // Rebuild from the durable checkpoint to catch missing rows, stale evidence
  // and incorrect run counts even when all three files are valid in isolation.
  const expected = buildQueueSnapshot(state, { now });
  if (snapshot?.source_run && !Object.hasOwn(snapshot.source_run, "changed_pr_numbers")) {
    delete expected.source_run.changed_pr_numbers;
  }
  if (!isDeepStrictEqual(snapshot, expected)) {
    throw new Error("Public queue differs from the rolling snapshot of the successful checkpoint.");
  }
  const run = state.last_run;
  if (delta.snapshot_kind || delta.generated_at !== run.scan_at || delta.merged_since !== run.merged_since
    || delta.incoming_count !== run.incoming_count || delta.total_cached_records !== state.records.length
    || !isDeepStrictEqual(delta.latest_scan.new_pr_numbers, run.new_pr_numbers)
    || !isDeepStrictEqual(delta.latest_scan.updated_pr_numbers, run.updated_pr_numbers)
    || !isDeepStrictEqual(delta.pending_enrichment_pr_numbers, state.pending_enrichment_pr_numbers)) {
    throw new Error("Daily scan does not match its successful checkpoint.");
  }
  if (snapshot.prs.length === 0) throw new Error("The entire rolling queue is empty.");

  const summary = summarizeFeed({ state, delta, snapshot }, now);
  const failures = [];
  if (summary.stuck > 0) failures.push(`${summary.stuck} enrichment retries pending for more than 48 hours.`);
  if (summary.eligible >= MIN_ELIGIBLE && !summary.verified) {
    failures.push(`No recent build ancestry checks among ${summary.eligible} Nightly candidates older than 72 hours.`);
  }
  if (failures.length) throw new Error(failures.join(" "));
  return summary;
}

export async function readPublicFeed(fetchImpl = fetch, data = {}) {
  // Keep the other files for diagnostics if one of the three requests fails.
  const files = { snapshot: "queue-snapshot", delta: "latest-scheduled-scan", state: "scheduled-scan-state" };
  const results = await Promise.allSettled(Object.entries(files).map(async ([key, name]) => {
    data[key] = await fetchRepoJsonFile({
      owner: "iAnonymous3000", repo: "brave-nightly-tracker", ref: "scan-data",
      path: `data/${name}.json`, fetchImpl,
    });
  }));
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
  return data;
}

// Re-query upstream separately from the scanner. Ignore the last overlap
// window to give GitHub's index time to catch up. One page checks the total
// count plus up to 100 PR identities, without walking mutable result pages.
export async function comparePublicMerges(snapshot, fetchImpl = fetch) {
  const until = Date.parse(snapshot.generated_at) - SCHEDULED_RESCAN_OVERLAP_HOURS * 3_600_000;
  if (until < Date.parse(snapshot.merged_since)) throw new Error("No stable coverage window to verify.");
  const search = await fetchMergedSearchResults({
    owner: "brave", repo: "brave-core", fetchImpl, searchPages: 1,
    mergedSince: snapshot.merged_since, mergedUntil: new Date(until).toISOString(),
  });
  if (search.incompleteResults || search.assemblyIncomplete) {
    throw new Error("Independent GitHub search was incomplete. Retry the monitor.");
  }
  const byId = new Map(snapshot.prs
    .filter((row) => Date.parse(row.merged_at_full) <= until)
    .map((row) => [row.pr_number, Date.parse(row.merged_at_full)]));
  const missing = search.prs.filter((row) => byId.get(row.pr_number) !== Date.parse(row.merged_at_full));
  if (byId.size !== search.totalCount || missing.length) {
    const sample = missing.slice(0, 5).map((row) => "#" + row.pr_number).join(", ");
    throw new Error(`Merge coverage differs. Queue ${byId.size}, GitHub ${search.totalCount}.`
      + (sample ? ` Missing or mismatched: ${sample}.` : ""));
  }
  return { upstream: search.totalCount, sampled: search.prs.length };
}

// Verify the sidecars after publication. A successful scan must not conceal
// a stale history file, lost replay inputs or a fresh coverage regression.
export function checkRegressionFiles(snapshot, history, registry, now = new Date()) {
  const proof = snapshot.prs.map(verifiedBuildEvidence).find((item) =>
    item?.status === "included" && item.release_platforms?.includes("Linux"));
  const raw = snapshot.runtime_report;
  const runtime = readRuntimeReport(raw, proof, snapshot.batch_id, now, snapshot.prs);
  const saved = readVerificationHistory(history, runtime ?? null, now);
  if (!saved) throw new Error("Published verification history does not match the runtime report.");
  if (!Array.isArray(registry) || !isDeepStrictEqual(raw.retained, registry)
    || !isDeepStrictEqual(registry, runtimeCases(snapshot.prs, registry).map(caseIdentity))) {
    throw new Error("Published regression registry differs from the tested cases.");
  }
  const drops = saved.changes.filter((item) => item.drop).map((item) => item.id);
  if (drops.length) throw new Error("Lost verification coverage for " + drops.slice(0, 10).join(", "));
  return { scans: saved.scans.length, cases: registry.length, transitions: saved.changes.length };
}

export async function runMonitor(fetchImpl = fetch, now = new Date()) {
  const data = {};
  try {
    await readPublicFeed(fetchImpl, data);
    const summary = checkFeed(data, now);
    // Historical feed fixtures can be validated without runtime observations.
    // The public monitor always requires current, conclusive browser checks.
    const comparison = await comparePublicMerges(data.snapshot, fetchImpl);
    const { runtime } = summary;
    if (runtime.status !== "passed") {
      const detail = runtime.reason || runtime.inconclusive?.join(", ");
      return { ok: false, ...summary, ...comparison, error: `Runtime report ${runtime.status}.${detail ? " " + detail : ""}` };
    }
    if (summary.upstream_tests && summary.upstream_tests.status !== "passed") {
      return { ok: false, ...summary, ...comparison, error: "Upstream evidence missing or incomplete. Inspect the component and source checks." };
    }
    if (data.snapshot.runtime_report?.schema === 3) {
      const [history, registry] = await Promise.all(["verification-history", "regression-cases"].map((name) =>
        fetchRepoJsonFile({ owner: "iAnonymous3000", repo: "brave-nightly-tracker", ref: "scan-data",
          path: "data/" + name + ".json", allowArray: name === "regression-cases", fetchImpl })));
      summary.regression = checkRegressionFiles(data.snapshot, history, registry, now);
    }
    return { ok: true, ...summary, ...comparison };
  } catch (error) {
    return { ok: false, ...summarizeFeed(data, now), error: error.message };
  }
}

if (import.meta.main) {
  const report = await runMonitor();
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}
