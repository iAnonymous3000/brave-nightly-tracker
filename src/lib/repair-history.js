import {
  hasNightlyMilestone,
  pickKeyPaths,
  refreshHeuristicClassification,
} from "./tracker-core.js";
import { isTimestampString, matchesPullRequest } from "./pr-evidence.js";
import { MAX_STORED_PATHS, retainedFilePaths } from "./test-scope.js";

// Older complete reads saved just the first 40 names. Never fill an unknown
// total or an explicitly failed read by assuming it was only compacted.
export function hasCompactedPaths(row) {
  const count = row.changed_files_count;
  return Number.isSafeInteger(row.pr_number) && row.pr_number > 0
    && Number.isSafeInteger(count) && count > 40 && count <= MAX_STORED_PATHS
    && Array.isArray(row.file_paths) && row.file_paths.length === 40
    && row.file_evidence_complete !== false && !row.files_truncated
    && [row.observed_files_count, row.reported_files_count].every((n) => n == null || n === count);
}

export function restoreFilePaths(row, evidence) {
  const pr = readFilePage(null, evidence, row.pr_number);
  const paths = pr.files.nodes.map((node) => node.path);
  if (!hasCompactedPaths(row) || pr.files.pageInfo.hasNextPage
    || pr.mergeCommit.oid !== row.merge_commit_sha || pr.url !== row.url
    || (row.base_branch && row.base_branch !== pr.baseRefName)
    || Date.parse(pr.mergedAt) !== Date.parse(row.merged_at_full)
    || paths.length !== row.changed_files_count || row.file_paths.some((path, i) => path !== paths[i])
    || paths.some((path) => /[\\\r\n]/.test(path) || path.split("/").some((part) => !part || part === ".." || part === "."))) {
    throw new Error("Compacted file list does not match the original merge.");
  }
  return refreshHeuristicClassification({ ...row, file_paths: paths });
}

export function needsHistoricalFiles(row) {
  return row.changed_files_count === 0 && row.file_evidence_complete !== true;
}

// Use the delta that actually touched the row, not the mutable current
// milestone, merge date, first_seen_at, or date of a later retained copy.
export function collectNightlyObservations(observations, delta, ids) {
  const at = delta.generated_at;
  if (delta.schema_version !== 1 || delta.owner !== "brave" || delta.repo !== "brave-core"
    || !Array.isArray(delta.checkpoint_blocked_reasons) || delta.checkpoint_blocked_reasons.length
    || !Array.isArray(delta.latest_scan?.new_pr_numbers) || !Array.isArray(delta.latest_scan?.updated_pr_numbers)
    || !Array.isArray(delta.prs)
    || delta.checkpoint_safe !== true || delta.checkpoint_advanced !== true
    || !isTimestampString(at) || delta.latest_scan?.scan_at !== at) return;
  const touched = new Set([...delta.latest_scan.new_pr_numbers, ...delta.latest_scan.updated_pr_numbers]);
  if (touched.size !== delta.prs.length || new Set(delta.prs.map((row) => row?.pr_number)).size !== touched.size) return;
  for (const row of delta.prs) {
    const id = row?.pr_number;
    if (!ids.has(id) || !touched.has(id) || row.last_scanned_at !== at
      || !matchesPullRequest("brave", "brave-core", id, row.url, row.api_url)
      || !isTimestampString(row.merged_at_full) || Date.parse(row.merged_at_full) > Date.parse(at)
      || !hasNightlyMilestone(row.milestone)) continue;
    const previous = observations.get(id);
    if (!previous || Date.parse(previous.at) > Date.parse(at)) {
      observations.set(id, { at, milestone: row.milestone });
    }
  }
}

// GitHub can cap its files connection at 3,000 entries, even when the
// separately reported total is higher. Keep a sample and mark it truncated.
export function cappedFileList(pr) {
  return pr.changedFiles > 3000 && pr.files?.totalCount === 3000;
}

// Otherwise the changedFiles and connection count must agree. Require an
// exhausted cursor and unique paths before calling a file list complete.
export function readFilePage(previous, pr, number) {
  const files = pr?.files;
  if (!Number.isSafeInteger(number) || number <= 0 || pr?.number !== number
    || pr.url !== `https://github.com/brave/brave-core/pull/${number}`
    || !isTimestampString(pr.mergedAt) || pr.state !== "MERGED"
    || !/^[a-f0-9]{40}$/.test(pr.mergeCommit?.oid)
    || typeof pr.baseRefName !== "string" || !pr.baseRefName.trim()
    || !Number.isSafeInteger(pr.changedFiles) || pr.changedFiles < 0
    || (files?.totalCount !== pr.changedFiles && !cappedFileList(pr)) || !Array.isArray(files.nodes)
    || typeof files.pageInfo?.hasNextPage !== "boolean"
    || !files.nodes.every((file) => typeof file?.path === "string" && file.path.trim()
      && Number.isSafeInteger(file.additions) && file.additions >= 0
      && Number.isSafeInteger(file.deletions) && file.deletions >= 0)) {
    throw new Error(`Invalid public file evidence for PR #${number}.`);
  }
  if (previous && (!previous.files.pageInfo.hasNextPage || previous.number !== number
    || previous.mergeCommit.oid !== pr.mergeCommit.oid || previous.baseRefName !== pr.baseRefName
    || previous.mergedAt !== pr.mergedAt || previous.changedFiles !== pr.changedFiles)) {
    throw new Error(`Inconsistent file pages for PR #${number}.`);
  }
  const nodes = [...(previous?.files.nodes || []), ...files.nodes];
  if (nodes.length > pr.changedFiles || new Set(nodes.map((file) => file.path)).size !== nodes.length
    || (files.pageInfo.hasNextPage
      ? !files.nodes.length || nodes.length === pr.changedFiles || typeof files.pageInfo.endCursor !== "string" || !files.pageInfo.endCursor
        || files.pageInfo.endCursor === previous?.files.pageInfo.endCursor
      : nodes.length !== pr.changedFiles)) {
    throw new Error(`Incomplete or duplicate file evidence for PR #${number}.`);
  }
  return { ...pr, files: { ...files, nodes } };
}

export function repairRecord(row, observation, evidence) {
  let result = row;
  if (observation && (!hasNightlyMilestone(row.nightly_intent_milestone)
    || !isTimestampString(row.nightly_intent_observed_at)
    || Date.parse(observation.at) < Date.parse(row.nightly_intent_observed_at))) {
    result = { ...result, nightly_intent_observed_at: observation.at,
      nightly_intent_milestone: observation.milestone };
  }
  if (!needsHistoricalFiles(row)) return refreshHeuristicClassification(result);
  const pr = readFilePage(null, evidence, row.pr_number);
  const truncated = cappedFileList(pr);
  if ((pr.files.pageInfo.hasNextPage && !truncated) || row.url !== pr.url
    || !(Date.parse(pr.mergedAt) <= Date.parse(row.last_scanned_at))) {
    throw new Error(`Cannot apply file evidence for PR #${row.pr_number}.`);
  }
  const files = pr.files.nodes.map((file) => ({
    filename: file.path,
    changes: file.additions + file.deletions,
  }));
  return refreshHeuristicClassification({
    ...result,
    merged_at: pr.mergedAt.slice(0, 10),
    merged_at_full: new Date(pr.mergedAt).toISOString(),
    merged_at_from_search: false,
    merge_commit_sha: pr.mergeCommit.oid,
    base_branch: pr.baseRefName,
    changed_files_count: truncated ? null : files.length,
    ...(truncated ? { reported_files_count: pr.changedFiles } : {}),
    observed_files_count: files.length,
    file_paths: retainedFilePaths(files),
    key_paths: pickKeyPaths(files),
    files_truncated: truncated,
    file_evidence_complete: !truncated,
  });
}
