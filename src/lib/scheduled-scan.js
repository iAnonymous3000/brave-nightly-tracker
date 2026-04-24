import {
  MERGE_LOOKBACK_DAYS,
  getLatestScan,
  isoDate,
  sortPRs,
  startOfUtcDayDaysAgo,
} from "./tracker-core.js";

export const SCHEDULED_SCAN_STATE_VERSION = 1;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeStoredNumberArray(values) {
  return Array.isArray(values)
    ? values.map((value) => Number(value)).filter((value) => Number.isInteger(value))
    : [];
}

function sanitizeStoredRecords(values) {
  return Array.isArray(values)
    ? values
      .filter((record) => isPlainObject(record) && Number.isInteger(Number(record.pr_number)))
      .map((record) => ({ ...record, pr_number: Number(record.pr_number) }))
    : [];
}

function sanitizeScanHistory(value) {
  return Array.isArray(value)
    ? value
      .filter((entry) => isPlainObject(entry) && typeof entry.scanned_at === "string")
      .map((entry) => ({
        ...entry,
        new_pr_numbers: sanitizeStoredNumberArray(entry.new_pr_numbers),
        updated_pr_numbers: sanitizeStoredNumberArray(entry.updated_pr_numbers),
      }))
    : [];
}

function sanitizeLastRun(value) {
  if (!isPlainObject(value)) return null;

  const scanAt = isoDate(value.scan_at);
  if (!scanAt) return null;

  return {
    scan_at: scanAt,
    merged_since: isoDate(value.merged_since),
    incoming_count: Number.isInteger(value.incoming_count) ? value.incoming_count : 0,
    total_cached_records: Number.isInteger(value.total_cached_records) ? value.total_cached_records : 0,
    total_results: Number.isInteger(value.total_results) ? value.total_results : 0,
    new_pr_numbers: sanitizeStoredNumberArray(value.new_pr_numbers),
    updated_pr_numbers: sanitizeStoredNumberArray(value.updated_pr_numbers),
    checkpoint_safe: value.checkpoint_safe !== false,
    checkpoint_advanced: value.checkpoint_advanced !== false,
    checkpoint_blocked_reasons: Array.isArray(value.checkpoint_blocked_reasons)
      ? value.checkpoint_blocked_reasons.filter((reason) => typeof reason === "string" && reason)
      : [],
    warnings: Array.isArray(value.warnings) ? value.warnings.filter((warning) => typeof warning === "string" && warning) : [],
  };
}

export function createEmptyScheduledScanState({ owner = "brave", repo = "brave-core" } = {}) {
  return {
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner,
    repo,
    last_attempted_scan_at: null,
    last_successful_scan_at: null,
    records: [],
    scan_history: [],
    last_run: null,
  };
}

export function sanitizeScheduledScanState(value, { owner = "brave", repo = "brave-core" } = {}) {
  const safe = isPlainObject(value) ? value : {};
  return {
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner: typeof safe.owner === "string" && safe.owner.trim() ? safe.owner : owner,
    repo: typeof safe.repo === "string" && safe.repo.trim() ? safe.repo : repo,
    last_attempted_scan_at: isoDate(safe.last_attempted_scan_at),
    last_successful_scan_at: isoDate(safe.last_successful_scan_at),
    records: sanitizeStoredRecords(safe.records),
    scan_history: sanitizeScanHistory(safe.scan_history),
    last_run: sanitizeLastRun(safe.last_run),
  };
}

export function resolveScheduledMergedSince(state, now = new Date()) {
  const checkpoint = isoDate(state?.last_successful_scan_at);
  if (checkpoint) return checkpoint;
  return startOfUtcDayDaysAgo(MERGE_LOOKBACK_DAYS, now).toISOString();
}

function pickTouchedPRNumbers(result) {
  const latestScan = getLatestScan(result?.nextHistory || []);
  return new Set([
    ...(latestScan?.new_pr_numbers || []),
    ...(latestScan?.updated_pr_numbers || []),
  ]);
}

function pickTouchedPRs(result) {
  const touched = pickTouchedPRNumbers(result);
  return sortPRs((result?.mergedRecords || []).filter((record) => touched.has(record.pr_number)));
}

export function buildScheduledRunSummary({ mergedSince, result, scanAt }) {
  const latestScan = getLatestScan(result?.nextHistory || []);
  const checkpointSafe = result?.checkpointSafe !== false;
  return {
    scan_at: isoDate(scanAt),
    merged_since: isoDate(mergedSince),
    incoming_count: Number.isInteger(result?.incomingCount) ? result.incomingCount : 0,
    total_cached_records: Array.isArray(result?.mergedRecords) ? result.mergedRecords.length : 0,
    total_results: Number.isInteger(latestScan?.total_results) ? latestScan.total_results : 0,
    new_pr_numbers: sanitizeStoredNumberArray(latestScan?.new_pr_numbers),
    updated_pr_numbers: sanitizeStoredNumberArray(latestScan?.updated_pr_numbers),
    checkpoint_safe: checkpointSafe,
    checkpoint_advanced: checkpointSafe,
    checkpoint_blocked_reasons: Array.isArray(result?.checkpointBlockedReasons)
      ? result.checkpointBlockedReasons.filter((reason) => typeof reason === "string" && reason)
      : [],
    warnings: Array.isArray(result?.warnings) ? result.warnings.filter((warning) => typeof warning === "string" && warning) : [],
  };
}

export function buildNextScheduledScanState({
  previousState,
  owner = "brave",
  repo = "brave-core",
  mergedSince,
  result,
  scanAt,
} = {}) {
  const safePrevious = sanitizeScheduledScanState(previousState, { owner, repo });
  const summary = buildScheduledRunSummary({ mergedSince, result, scanAt });

  return {
    ...safePrevious,
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner,
    repo,
    last_attempted_scan_at: summary.scan_at,
    last_successful_scan_at: summary.checkpoint_advanced
      ? summary.scan_at
      : safePrevious.last_successful_scan_at,
    records: summary.checkpoint_advanced
      ? sanitizeStoredRecords(result?.mergedRecords)
      : safePrevious.records,
    scan_history: summary.checkpoint_advanced
      ? sanitizeScanHistory(result?.nextHistory)
      : safePrevious.scan_history,
    last_run: summary,
  };
}

export function buildScheduledScanArtifact({
  owner = "brave",
  repo = "brave-core",
  mergedSince,
  result,
  scanAt,
} = {}) {
  const summary = buildScheduledRunSummary({ mergedSince, result, scanAt });
  return {
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner,
    repo,
    generated_at: summary.scan_at,
    merged_since: summary.merged_since,
    incoming_count: summary.incoming_count,
    total_cached_records: summary.total_cached_records,
    latest_scan: {
      scan_at: summary.scan_at,
      total_results: summary.total_results,
      new_pr_numbers: summary.new_pr_numbers,
      updated_pr_numbers: summary.updated_pr_numbers,
    },
    checkpoint_safe: summary.checkpoint_safe,
    checkpoint_advanced: summary.checkpoint_advanced,
    checkpoint_blocked_reasons: summary.checkpoint_blocked_reasons,
    warnings: summary.warnings,
    prs: pickTouchedPRs(result),
  };
}

export function sanitizeScheduledScanArtifact(value, { owner = "brave", repo = "brave-core" } = {}) {
  const safe = isPlainObject(value) ? value : {};
  const latestScan = isPlainObject(safe.latest_scan) ? safe.latest_scan : {};

  return {
    schema_version: Number.isInteger(safe.schema_version) ? safe.schema_version : SCHEDULED_SCAN_STATE_VERSION,
    owner: typeof safe.owner === "string" && safe.owner.trim() ? safe.owner : owner,
    repo: typeof safe.repo === "string" && safe.repo.trim() ? safe.repo : repo,
    generated_at: isoDate(safe.generated_at),
    merged_since: isoDate(safe.merged_since),
    incoming_count: Number.isInteger(safe.incoming_count) ? safe.incoming_count : 0,
    total_cached_records: Number.isInteger(safe.total_cached_records) ? safe.total_cached_records : 0,
    latest_scan: {
      scan_at: isoDate(latestScan.scan_at),
      total_results: Number.isInteger(latestScan.total_results) ? latestScan.total_results : 0,
      new_pr_numbers: sanitizeStoredNumberArray(latestScan.new_pr_numbers),
      updated_pr_numbers: sanitizeStoredNumberArray(latestScan.updated_pr_numbers),
    },
    checkpoint_safe: safe.checkpoint_safe !== false,
    checkpoint_advanced: safe.checkpoint_advanced !== false,
    checkpoint_blocked_reasons: Array.isArray(safe.checkpoint_blocked_reasons)
      ? safe.checkpoint_blocked_reasons.filter((reason) => typeof reason === "string" && reason)
      : [],
    warnings: Array.isArray(safe.warnings) ? safe.warnings.filter((warning) => typeof warning === "string" && warning) : [],
    prs: sanitizeStoredRecords(safe.prs),
  };
}
