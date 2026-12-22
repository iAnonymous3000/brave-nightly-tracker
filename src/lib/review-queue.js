import {
  hasNightlyIntent, isoDate, mergePRRecords, mergeScanHistory, pruneCachedRecords,
  prMatchesQuery, refreshHeuristicClassification, sortPRs,
} from "./tracker-core.js";
import { editorialFor, groupChanges, hasRevert, verifiedBuildEvidence } from "./editorial.js";
import { sanitizeStoredRecords } from "./queue-state.js";

export function alreadyApplied(artifact, { coverage, records, scanHistory }) {
  if (!artifact?.generated_at) return false;
  const stamp = isoDate(artifact.generated_at);
  if (artifact.snapshot_kind === "rolling") {
    if (coverage?.batchId !== artifact.batch_id) return false;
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

export function reviewViews(records, coverage) {
  const ids = coverage?.ids && new Set(coverage.ids);
  const recent = records.filter((pr) => {
    if (!ids) return !coverage || isoDate(pr.merged_at_full) >= coverage.from;
    return ids.has(pr.pr_number) || isoDate(pr.merged_at_full) > coverage.publishedAt;
  });
  const groups = sortPRs(groupChanges(recent));
  const nightly = groups.filter((pr) => hasNightlyIntent(pr) && !hasRevert(pr)
    && editorialFor(pr).type !== "uplift");
  const proof = recent.map(verifiedBuildEvidence).filter(Boolean)
    .sort((a, b) => Date.parse(b.checked_at) - Date.parse(a.checked_at))[0];
  return {
    proof,
    recentCount: recent.length,
    changes: nightly,
    source: groups.filter((pr) => {
      const evidence = verifiedBuildEvidence(pr);
      return evidence?.status === "included" && evidence.tag_sha === proof?.tag_sha && !hasRevert(pr);
    }),
    review: groups.filter((pr) => editorialFor(pr).needsReview),
    all: records,
  };
}
