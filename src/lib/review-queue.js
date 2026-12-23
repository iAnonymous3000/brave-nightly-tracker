import { releaseDataDescription } from "./release-checks.js";
import { readUpstreamReport, sameScanReport } from "./upstream.js";
import { readPortableReport } from "./portable.js";
import { publishedTestInputs } from "./test-plan.js";
import {
  hasNightlyIntent, isoDate, mergePRRecords, mergeScanHistory, pruneCachedRecords,
  prMatchesQuery, refreshHeuristicClassification, sortPRs,
} from "./tracker-core.js";
import { editorialFor, groupChanges, hasRevert, verifiedBuildEvidence } from "./editorial.js";
import { readRuntimeReport, availabilityFor, availabilityGroup } from "./availability.js";
import { sanitizeStoredRecords } from "./queue-state.js";

export function alreadyApplied(artifact, { coverage, records, scanHistory }) {
  if (!artifact?.generated_at) return false;
  const stamp = isoDate(artifact.generated_at);
  if (artifact.snapshot_kind === "rolling") {
    if (coverage?.batchId !== artifact.batch_id
      || JSON.stringify(artifact.upstream_report ?? null) !== JSON.stringify(coverage.upstream ?? null)
      || JSON.stringify(artifact.portable_report ?? null) !== JSON.stringify(coverage.portable ?? null)
      || JSON.stringify(artifact.runtime_report ?? null) !== JSON.stringify(coverage.runtime ?? null)) return false;
    // A repaired publication can keep its original collector checkpoint.
    const saved = new Map(records.map((pr) => [pr.pr_number, pr.build_evidence]));
    for (const pr of artifact.prs) {
      const proof = pr.build_evidence;
      const prior = saved.get(pr.pr_number);
      if (!proof || Date.parse(prior?.checked_at) > Date.parse(proof.checked_at)) continue;
      if (["checked_at", "tag_sha", "browser_sha", "version", "status", "merge_sha"]
        .some((field) => proof[field] !== prior?.[field])) return false;
    }
  } else if (!scanHistory.some((entry) => entry.scanned_at === stamp)) return false;
  const present = new Set(records.map((pr) => pr.pr_number));
  return artifact.prs.every((pr) => present.has(pr.pr_number));
}

function evidencePending(records, pending) {
  return records.filter((pr) => pending.has(pr.pr_number) && pr.file_evidence_complete !== true)
    .map((pr) => pr.pr_number);
}

// Last fetch and snapshot coverage are different clocks. A manual scan may be
// newer but shorter. Keep its extra rows and any unresolved work outside the feed.
export function planImport(artifact, current, protectedNumbers = []) {
  const rows = sanitizeStoredRecords(artifact.prs).map(refreshHeuristicClassification);
  if (rows.length !== artifact.prs.length) throw new Error("Invalid PRs in the published queue.");
  const stamp = isoDate(artifact.generated_at);
  const old = current.coverage;
  const rolling = artifact.snapshot_kind === "rolling";
  if (rolling && old?.publishedAt > stamp) throw new Error("A newer snapshot is already saved.");
  const merged = mergePRRecords(current.records, rows, stamp);
  const ids = new Set(rows.map((row) => row.pr_number));
  const pending = evidencePending(merged, new Set([...current.pending, ...artifact.pending_enrichment_pr_numbers]));
  // A later manual observation can include a late-indexed merge even
  // inside an earlier snapshot's time range.
  if (rolling) {
    for (const pr of merged) {
      if (pr.last_scanned_at > stamp && isoDate(pr.merged_at_full) >= artifact.merged_since) ids.add(pr.pr_number);
    }
  }
  const keep = new Set([...protectedNumbers, ...pending, ...ids]);
  const records = pruneCachedRecords(merged, keep);
  const scanHistory = mergeScanHistory(current.scanHistory, rows, stamp, current.records);
  const lastFetch = [isoDate(current.lastFetch), stamp].filter(Boolean).sort().at(-1);
  const through = old?.through > stamp && old.from <= stamp ? old.through : stamp;
  const gaps = [...(old?.gaps || [])];
  if (old?.through && old.through < artifact.merged_since) {
    gaps.push(`No scan coverage between ${old.through} and ${artifact.merged_since}.`);
  }
  const coverage = rolling ? {
    from: artifact.merged_since, through, publishedAt: stamp,
    source: "scheduled", batchId: artifact.batch_id, ids: [...ids],
    runtime: artifact.runtime_report ?? null,
    upstream: artifact.upstream_report ?? null,
    portable: artifact.portable_report ?? null,
    runtimeInputs: [2, 3].includes(artifact.runtime_report?.schema) ? publishedTestInputs(rows) : null,
    batchChanges: artifact.source_run?.changed_pr_numbers || [],
    batchNew: artifact.source_run?.new_count, batchUpdated: artifact.source_run?.updated_count,
    complete: true, gaps: gaps.slice(-5),
  } : old;
  const covered = rolling && (!current.lastFetch || stamp >= isoDate(current.lastFetch))
    && (!old?.through || old.through >= artifact.merged_since);
  const warnings = [...new Set([...(covered ? [] : current.warnings), ...artifact.warnings])];
  return { records, scanHistory, lastFetch, pending, coverage, warnings, revision: current.revision };
}

export function planScan(result, current, since, sample) {
  if (!sample && result.checkpointSafe !== true) {
    throw new Error([...(result.checkpointBlockedReasons || []), "Incomplete search. Previous queue preserved."].join(" "));
  }
  const old = current.coverage;
  const overlap = old?.batchId && old.through >= since;
  const ids = new Set(old?.ids);
  if (overlap) {
    for (const pr of result.mergedRecords) {
      const time = isoDate(pr.merged_at_full);
      if (time >= since && time <= result.scanAt) ids.add(pr.pr_number);
    }
  }
  const gaps = [...(old?.gaps || [])];
  if (old?.through && old.through < since) gaps.push(`No scan coverage between ${old.through} and ${since}.`);
  return {
    records: result.mergedRecords, scanHistory: result.nextHistory,
    revision: current.revision, lastFetch: result.scanAt,
    warnings: result.warnings, pending: result.pendingEnrichmentPrNumbers || [],
    coverage: {
      ...(overlap ? { ...old, ids: [...ids] } : {}), from: overlap && old.from < since ? old.from : since,
      through: result.scanAt, source: sample ? "sample" : "manual", complete: true, gaps: gaps.slice(-5),
    },
  };
}

export function matchesChange(pr, query) {
  return prMatchesQuery(pr, query) || Boolean(pr.related_prs?.some((item) => prMatchesQuery(item, query)));
}

export function reviewViews(records, coverage, now = new Date()) {
  const ids = coverage?.ids && new Set(coverage.ids);
  const recent = records.filter((pr) => {
    if (!ids) return !coverage || isoDate(pr.merged_at_full) >= coverage.from;
    return ids.has(pr.pr_number) || isoDate(pr.merged_at_full) > coverage.publishedAt;
  });
  const families = sortPRs(groupChanges(recent));
  const proofs = recent.map(verifiedBuildEvidence).filter(Boolean)
    .sort((a, b) => Date.parse(b.checked_at) - Date.parse(a.checked_at));
  const proof = proofs[0];
  const sameRelease = (entry) => Boolean(proof && entry && entry.version === proof.version
    && entry.tag_sha === proof.tag_sha && entry.browser_sha === proof.browser_sha);
  const hasLinux = proofs.some((entry) => sameRelease(entry) && entry.status === "included"
    && entry.release_platforms?.includes("Linux") && entry.checked_at === proof.checked_at);
  const inputs = coverage?.runtimeInputs;
  const validInputs = Array.isArray(inputs) && inputs.every((item) => item && Number.isInteger(item.pr_number)
    && typeof item.title === "string" && Array.isArray(item.file_paths)
    && item.file_paths.every((path) => typeof path === "string"));
  const report = hasLinux && Date.parse(proof.checked_at) >= Date.parse(coverage?.publishedAt)
    ? readRuntimeReport(coverage?.runtime, proof, coverage?.batchId, now, validInputs ? inputs : recent) : null;
  const batch = { prs: recent, batch_id: coverage?.batchId };
  // Never combine independent runs, even if both inspected the same tag.
  const forRun = (raw) => sameScanReport(raw, coverage?.runtime);
  const upstream = readUpstreamReport(forRun(coverage?.upstream), batch, now);
  const portable = readPortableReport(forRun(coverage?.portable), batch, now);
  const byNumber = new Map(upstream?.results.map((r) => [r.pr, r]));
  const reverted = new Map();
  for (const group of families.filter(hasRevert)) {
    const ids = [...new Set([...group.revert_pr_numbers,
      ...group.related_prs.filter(hasRevert).map((row) => row.pr_number)])];
    for (const member of [group, ...group.related_prs]) {
      reverted.set(member.pr_number, ids.filter((id) => id !== member.pr_number));
    }
  }
  const candidates = new Set(recent.map((pr) => pr.pr_number));
  const blockerCounts = {};
  const counts = { code: 0, untested: 0, verified: 0, limited: 0 };
  if (portable?.results.length) counts.component = 0;
  const all = records.map((pr) => {
    // Never take derived state from a cached row. A manual scan, newer
    // build, reported revert or aged-out observation can change the result.
    const current = candidates.has(pr.pr_number) && !reverted.has(pr.pr_number)
      && sameRelease(verifiedBuildEvidence(pr));
    const availability = current ? availabilityFor(pr, report) : null;
    if (availability) {
      const upstreamPR = byNumber.get(pr.pr_number);
      if (upstreamPR && upstreamPR.merge === pr.merge_commit_sha) {
        availability.upstream = { ...upstreamPR, runUrl: upstream.runUrl, tag: upstream.tag };
      }
      const suites = portable?.results.filter((r) => r.pr_number === pr.pr_number && r.merge_sha === pr.merge_commit_sha);
      if (suites?.length) {
        availability.components = { suites, runUrl: portable.runUrl, tag: portable.tag };
        if (availability.status === "untested" && suites.every((suite) => suite.status === "passed")) {
          availability.status = "component";
          availability.description = "Tests passed against isolated release source. User-facing behavior remains unverified.";
        }
      }
      if (availability.status === "untested") {
        const description = releaseDataDescription(availability.upstream?.dataChecks);
        if (description) {
          availability.status = "data";
          availability.description = description;
        } else {
          const kind = availability.blocker.kind;
          blockerCounts[kind] = (blockerCounts[kind] ?? 0) + 1;
        }
      }
    }
    const key = availabilityGroup(availability);
    if (Object.hasOwn(counts, key)) counts[key]++;
    return { ...pr, availability, revert_pr_numbers: reverted.get(pr.pr_number) ?? [] };
  });
  const byId = new Map(all.map((pr) => [pr.pr_number, pr.availability]));
  // Browser checks outlive the rolling PR window. Link only exact,
  // non-reverted merges with source evidence in this release.
  const runtime = report && {
    ...report,
    checks: report.checks.map((check) => ({
      ...check, prNumbers: check.prNumbers.filter((number) => byId.get(number)?.id === check.id),
    })),
  };
  const groups = families.map((pr) => ({ ...pr, availability: byId.get(pr.pr_number) }));
  const nightly = groups.filter((pr) => hasNightlyIntent(pr) && !hasRevert(pr)
    && editorialFor(pr).type !== "uplift");
  return {
    proof, runtime, counts, blockerCounts, upstream, portable,
    recentCount: recent.length,
    changes: nightly,
    source: groups.filter((pr) => {
      const evidence = verifiedBuildEvidence(pr);
      return evidence?.status === "included" && sameRelease(evidence) && !hasRevert(pr);
    }),
    review: groups.filter((pr) => editorialFor(pr).needsReview),
    all,
  };
}
